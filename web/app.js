import { api, clearSession } from "./api.js";
import { element, label, setMessage, tableContainer } from "./dom.js";

const app = document.querySelector("#app");

function renderLogin() {
  const message = element("p", { className: "message danger" });
  const employeeId = element("input", {
    name: "employeeId", required: true, maxLength: 50, inputMode: "text"
  });
  const pin = element("input", {
    name: "pin", required: true, type: "password", pattern: "\\d{6}",
    maxLength: 6, inputMode: "numeric"
  });
  const form = element("form", {}, [
    label("Employee ID", employeeId),
    label("6-digit PIN", pin),
    element("button", { type: "submit", text: "Sign in" }),
    message
  ]);

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    const response = await api("login", Object.fromEntries(new FormData(form)));
    if (!response.ok) {
      setMessage(message, "Unable to sign in. Check your details and try again.", true);
      return;
    }
    sessionStorage.setItem("token", response.token);
    sessionStorage.setItem("role", response.role);
    sessionStorage.setItem("employeeId", response.employeeId);
    await loadDashboard();
  });

  app.replaceChildren(element("section", { className: "card login-card" }, [
    element("h1", { text: "Leave Management" }),
    element("p", {
      className: "muted",
      text: "Sign in with your employee ID and 6-digit PIN."
    }),
    form
  ]));
}

async function loadDashboard() {
  if (!sessionStorage.getItem("token")) {
    renderLogin();
    return;
  }
  const response = await api("list");
  if (!response.ok) {
    clearSession();
    renderLogin();
    return;
  }
  renderApplication(response);
}

function renderApplication(data) {
  const signOut = element("button", {
    text: "Sign out",
    onClick: async () => {
      await api("logout");
      clearSession();
      renderLogin();
    }
  });
  const header = element("header", { className: "row page-header" }, [
    element("div", {}, [
      element("strong", { text: "LEAVE MANAGEMENT" }),
      element("h1", { text: data.employee.name })
    ]),
    signOut
  ]);
  const content = data.employee.role === "employee"
    ? renderEmployee(data)
    : renderManager(data);
  app.replaceChildren(header, content);
}

function renderEmployee(data) {
  const balance = data.balances[data.employee.employeeId];
  const balanceLabels = {
    accrued: "Accrued",
    used: "Used",
    pending: "Pending",
    available: "Available"
  };
  const message = element("p", { className: "message" });
  const warning = element("p", { className: "warning" });
  const days = element("input", {
    name: "days", type: "number", min: 0.5, step: 0.5, required: true
  });
  const startDate = element("input", { name: "startDate", type: "date", required: true });
  const endDate = element("input", { name: "endDate", type: "date", required: true });
  const type = element("select", { name: "type" }, [
    element("option", { value: "annual", text: "Annual" }),
    element("option", { value: "sick", text: "Sick" }),
    element("option", { value: "unpaid", text: "Unpaid" })
  ]);
  const reason = element("textarea", {
    name: "reason", required: true, maxLength: 1000
  });
  const form = element("form", { className: "grid" }, [
    label("Type", type),
    label("Start date", startDate),
    label("End date", endDate),
    label("Days", days),
    label("Reason", reason),
    warning,
    element("button", { type: "submit", text: "Submit request" }),
    message
  ]);

  days.addEventListener("input", () => {
    const projected = balance.available - Number(days.value || 0);
    warning.textContent = projected < 0
      ? "Warning: this request would make your annual balance negative. You can still submit it."
      : "";
  });
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    const payload = Object.fromEntries(new FormData(form));
    payload.days = Number(payload.days);
    const response = await api("apply", payload);
    if (!response.ok) {
      setMessage(message, response.error || "Unable to submit request.", true);
      return;
    }
    await loadDashboard();
  });

  const balanceCards = ["accrued", "used", "pending", "available"].map((key) =>
    element("div", { className: "card balance-card" }, [
      element("span", { className: "muted", text: balanceLabels[key] }),
      element("strong", {
        className: balance[key] < 0 ? "danger balance-value" : "balance-value",
        text: String(balance[key])
      })
    ])
  );
  return element("div", {}, [
    element("section", { className: "grid" }, balanceCards),
    element("section", { className: "card" }, [
      element("h2", { text: "Apply for leave" }), form
    ]),
    element("section", { className: "card" }, [
      element("h2", { text: "Leave history" }),
      tableContainer(leaveTable(data.leaves, data.employees, true))
    ])
  ]);
}

function renderManager(data) {
  const pending = data.leaves.filter((leave) =>
    leave.status === "pending" &&
    leave.employeeId !== data.employee.employeeId
  );
  const ownData = {
    ...data,
    leaves: data.leaves.filter((leave) =>
      leave.employeeId === data.employee.employeeId
    )
  };
  const sections = [
    renderEmployee(ownData),
    element("section", { className: "card" }, [
      element("h2", { text: "Pending approvals" }),
      tableContainer(approvalTable(pending, data))
    ]),
    element("section", { className: "card" }, [
      element("h2", { text: "Admin dashboard" }),
      element("p", {
        text: `${data.employees.length} employees · ${pending.length} pending requests`
      }),
      tableContainer(employeeTable(data.employees, data.balances)),
      filterControls(data)
    ])
  ];
  if (data.employee.role === "admin") {
    sections.push(renderAdminManagement(data));
  }
  return element("div", {}, sections);
}

function renderAdminManagement(data) {
  const message = element("p", { className: "message" });
  const pin = element("input", {
    name: "pin", type: "password", required: true, maxLength: 6,
    pattern: "\\d{6}", inputMode: "numeric"
  });
  const role = roleSelect();
  const manager = managerSelect(data.employees);
  const form = element("form", { className: "grid management-form" }, [
    label("Employee ID", element("input", {
      name: "employeeId", required: true, maxLength: 50
    })),
    label("Name", element("input", { name: "name", required: true })),
    label("Email", element("input", { name: "email", type: "email", required: true })),
    label("Role", role),
    label("Manager", manager),
    label("Join date", element("input", { name: "joinDate", type: "date" })),
    label("6-digit PIN", pin),
    element("button", { type: "submit", text: "Create employee" }),
    message
  ]);
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    const response = await api("createEmployee",
      Object.fromEntries(new FormData(form)));
    if (!response.ok) {
      setMessage(message, response.error || "Unable to create employee.", true);
      return;
    }
    pin.value = "";
    setMessage(message, "Employee created.");
    await loadDashboard();
  });

  const table = createTable([
    "Employee", "Email", "Role", "Manager", "Active", "Actions"
  ]);
  data.employees.forEach((employee) => appendManagementRow(
    table, employee, data, message
  ));
  return element("section", { className: "card" }, [
    element("h2", { text: "Manage employees" }),
    form,
    tableContainer(table)
  ]);
}

function roleSelect() {
  return element("select", { name: "role" }, [
    element("option", { value: "employee", text: "Employee" }),
    element("option", { value: "approver", text: "Approver" }),
    element("option", { value: "admin", text: "Admin" })
  ]);
}

function managerSelect(employees, current = "") {
  return element("select", { name: "managerId" }, [
    element("option", { value: "", text: "No manager" }),
    ...employees.filter((employee) =>
      employee.active === true || String(employee.active).toUpperCase() === "TRUE"
    ).map((employee) =>
      element("option", {
        value: employee.employeeId, text: employee.name
      }))
  ].map((option) => {
    if (option.value === current) option.selected = true;
    return option;
  }));
}

function appendManagementRow(table, employee, data, message) {
  const role = roleSelect();
  role.value = employee.role;
  const manager = managerSelect(data.employees, employee.managerId);
  if (manager.querySelector(`option[value="${employee.employeeId}"]`)) {
    manager.querySelector(`option[value="${employee.employeeId}"]`).remove();
  }
  const email = element("input", { type: "email", value: employee.email || "" });
  const active = element("input", { type: "checkbox" });
  active.checked = employee.active === true ||
    String(employee.active).toUpperCase() === "TRUE";
  const pin = element("input", {
    type: "password", maxLength: 6, pattern: "\\d{6}", inputMode: "numeric",
    placeholder: "New PIN"
  });
  const save = element("button", {
    text: "Save",
    onClick: async () => {
      const response = await api("updateEmployeeDetails", {
        employeeId: employee.employeeId,
        role: role.value,
        managerId: manager.value,
        email: email.value,
        active: active.checked ? "true" : "false"
      });
      setMessage(message, response.ok ? "Employee updated." :
        (response.error || "Unable to update employee."), !response.ok);
      if (response.ok) await loadDashboard();
    }
  });
  const reset = element("button", {
    text: "Reset PIN",
    onClick: async () => {
      if (!pin.value) {
        setMessage(message, "Enter a new 6-digit PIN first.", true);
        return;
      }
      const response = await api("resetPin", {
        employeeId: employee.employeeId, pin: pin.value
      });
      pin.value = "";
      setMessage(message, response.ok ? "PIN reset." :
        (response.error || "Unable to reset PIN."), !response.ok);
    }
  });
  appendRow(table, [
    employee.name,
    email,
    role,
    manager,
    active,
    element("div", { className: "row" }, [pin, reset, save])
  ]);
}

function approvalTable(leaves, data) {
  const table = createTable([
    "Requester", "Type", "Dates", "Days", "Reason", "Current balance", "Actions"
  ]);
  leaves.forEach((leave) => {
    const employee = data.employees.find((item) => item.employeeId === leave.employeeId);
    const balance = data.balances[leave.employeeId];
    const note = element("input", {
      placeholder: "Decision note", maxLength: 1000
    });
    appendRow(table, [
      employee ? employee.name : leave.employeeId,
      leave.type,
      `${leave.startDate} – ${leave.endDate}`,
      leave.days,
      leave.reason,
      balance ? balance.available : "",
      element("div", { className: "row" }, [
        note,
        element("button", {
          text: "Approve",
          onClick: () => decide(leave.leaveId, "approved", note.value)
        }),
        element("button", {
          text: "Reject",
          onClick: () => decide(leave.leaveId, "rejected", note.value)
        })
      ])
    ]);
  });
  return table;
}

async function decide(leaveId, status, note) {
  const response = await api("decide", { leaveId, status, note });
  if (response.ok) await loadDashboard();
}

function employeeTable(employees, balances) {
  const table = createTable(["Employee", "Accrued", "Used", "Pending", "Available"]);
  employees.forEach((employee) => {
    const balance = balances[employee.employeeId] || {};
    appendRow(table, [
      employee.name, balance.accrued, balance.used,
      balance.pending, balance.available
    ]);
  });
  return table;
}

function filterControls(data) {
  const status = element("select", {}, [
    element("option", { value: "", text: "All statuses" }),
    ...["pending", "approved", "rejected", "cancelled"].map((value) =>
      element("option", { value, text: value }))
  ]);
  const employee = element("select", {}, [
    element("option", { value: "", text: "All employees" }),
    ...data.employees.map((item) =>
      element("option", { value: item.employeeId, text: item.name }))
  ]);
  const from = element("input", { type: "date" });
  const to = element("input", { type: "date" });
  const results = element("div");
  const update = () => {
    const filtered = data.leaves.filter((leave) =>
      (!status.value || leave.status === status.value) &&
      (!employee.value || leave.employeeId === employee.value) &&
      (!from.value || leave.startDate >= from.value) &&
      (!to.value || leave.endDate <= to.value)
    );
    results.replaceChildren(
      tableContainer(leaveTable(filtered, data.employees))
    );
  };
  [status, employee, from, to].forEach((control) =>
    control.addEventListener("change", update));
  update();
  return element("div", { className: "filters" }, [
    element("h3", { text: "Filter leaves" }),
    element("div", { className: "grid" }, [status, employee, from, to]),
    results
  ]);
}

function leaveTable(leaves, employees = [], personal = false) {
  const headers = personal
    ? ["Type", "Dates", "Days", "Status", "Reason"]
    : ["Employee", "Type", "Dates", "Days", "Status", "Reason"];
  const table = createTable(headers);
  leaves.forEach((leave) => {
    const employee = employees.find((item) => item.employeeId === leave.employeeId);
    const values = [
      leave.type,
      `${leave.startDate} – ${leave.endDate}`,
      leave.days,
      leave.status,
      leave.reason
    ];
    if (!personal) {
      values.unshift(employee ? employee.name : leave.employeeId);
    }
    appendRow(table, values);
  });
  return table;
}

function createTable(headers) {
  const table = element("table");
  const headerRow = element("tr");
  headers.forEach((header) => headerRow.append(element("th", { text: header })));
  table.append(
    element("thead", {}, [headerRow]),
    element("tbody")
  );
  return table;
}

function appendRow(table, values) {
  const row = element("tr");
  values.forEach((value) => {
    const cell = element("td");
    cell.append(value instanceof Node
      ? value
      : document.createTextNode(String(value ?? "")));
    row.append(cell);
  });
  table.querySelector("tbody").append(row);
}

renderLogin();
