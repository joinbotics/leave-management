function doPost(event) {
  try {
    var payload = parsePayload_(event);
    if (payload.action === "login") {
      return login_(payload);
    }

    if (payload.action === "logout") {
      return logout_(payload);
    }

    var actor = requireSession_(payload.token);

    if (payload.action === "list") {
      return listData_(actor);
    }

    if (payload.action === "apply") {
      checkWriteRateLimit_(actor.employeeId);
      return applyLeave_(actor, payload);
    }

    if (payload.action === "decide") {
      checkWriteRateLimit_(actor.employeeId);
      return decideLeave_(actor, payload);
    }

    if (payload.action === "createEmployee") {
      return createEmployeeForAdmin_(actor, payload);
    }

    if (payload.action === "resetPin") {
      return resetPinForAdmin_(actor, payload);
    }

    if (payload.action === "updateEmployeeDetails") {
      return updateEmployeeDetailsForAdmin_(actor, payload);
    }

    return json_({ ok: false, error: "Unable to process request" });
  } catch (error) {
    console.error(String(error));
    return json_({ ok: false, error: publicError_(error) });
  }
}

function parsePayload_(event) {
  if (!event || !event.postData || typeof event.postData.contents !== "string") {
    throw new Error("Invalid request");
  }

  var payload = JSON.parse(event.postData.contents);
  if (!payload || typeof payload !== "object") {
    throw new Error("Invalid request");
  }
  return payload;
}

function publicError_(error) {
  var message = String(error && error.message ? error.message : "");
  var safeMessages = [
    "Invalid credentials",
    "Unauthorized",
    "Invalid request",
    "Leave dates overlap an existing request",
    "Too many requests",
    "Employee already exists",
    "Employee not found",
    "PIN must be six digits",
    "Employee ID must be 1-50 letters, digits, _ or -",
    "Role must be employee, approver, or admin",
    "Manager must be an existing active employee",
    "Active must be true or false",
    "You cannot demote or deactivate yourself",
    "Join date must be YYYY-MM-DD"
  ];
  return safeMessages.indexOf(message) >= 0 ||
    message.indexOf("Missing script properties: ") === 0
    ? message : "Unable to process request";
}

function json_(body) {
  var response = ContentService
    .createTextOutput(JSON.stringify(body))
    .setMimeType(ContentService.MimeType.JSON);

  return response;
}

function purgeStaleSecurityRows_() {
  purgeRows_("Sessions", function(row) {
    return new Date(row.expiresAt).getTime() <= Date.now();
  });
  purgeRows_("LoginAttempts", function(row) {
    var firstAt = new Date(row.firstAt).getTime();
    var lockedUntil = new Date(row.lockedUntil).getTime();
    return firstAt + 15 * 60 * 1000 <= Date.now() &&
      lockedUntil <= Date.now();
  });
}

function purgeRows_(tabName, shouldDelete) {
  var rows = readRows_(tabName);
  var sheet = spreadsheet_().getSheetByName(tabName);
  for (var index = rows.length - 1; index >= 0; index -= 1) {
    if (shouldDelete(rows[index])) {
      sheet.deleteRow(index + 2);
    }
  }
}

function logout_(payload) {
  var token = String(payload.token || "");
  if (!token) {
    return json_({ ok: true });
  }

  var lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    var rows = readRows_("Sessions");
    var rowIndex = rows.findIndex(function(row) {
      return row.token === token;
    });
    if (rowIndex >= 0) {
      spreadsheet_().getSheetByName("Sessions").deleteRow(rowIndex + 2);
    }
    return json_({ ok: true });
  } finally {
    lock.releaseLock();
  }
}

function listData_(actor) {
  var leaves = readRows_("Leaves");
  var employees = readRows_("Employees");
  var allowedEmployees = visibleEmployees_(actor, employees);
  var visibleEmployees = allowedEmployees.map(publicEmployee_);
  var visibleLeaves = visibleLeaves_(actor, leaves, employees);

  var balances = {};
  allowedEmployees.forEach(function(employee) {
    balances[employee.employeeId] = calculateBalance_(
      employee,
      leaves,
      new Date()
    );
  });

  return json_({
    ok: true,
    employee: publicEmployee_(actor),
    employees: visibleEmployees,
    leaves: visibleLeaves,
    balances: balances
  });
}

function publicEmployee_(employee) {
  return {
    employeeId: employee.employeeId,
    name: employee.name,
    email: employee.email,
    role: employee.role,
    managerId: employee.managerId,
    active: employee.active
  };
}

function requireAdmin_(actor) {
  validateAdminActor_(actor);
}

function createEmployeeForAdmin_(actor, payload) {
  requireAdmin_(actor);
  checkWriteRateLimit_(actor.employeeId);
  var lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    addEmployeeWithValues_({
      employeeId: payload.employeeId,
      pin: payload.pin,
      name: payload.name,
      email: payload.email,
      role: payload.role,
      managerId: payload.managerId,
      joinDate: payload.joinDate
    }, { lockHeld: true });
    audit_(actor.employeeId, "employee_created", payload.employeeId, "admin");
    return json_({ ok: true });
  } finally {
    lock.releaseLock();
  }
}

function resetPinForAdmin_(actor, payload) {
  requireAdmin_(actor);
  checkWriteRateLimit_(actor.employeeId);
  var lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    setPinWithValues_({
      employeeId: payload.employeeId,
      pin: payload.pin
    }, { lockHeld: true });
    audit_(actor.employeeId, "employee_pin_reset", payload.employeeId, "admin");
    return json_({ ok: true });
  } finally {
    lock.releaseLock();
  }
}

function updateEmployeeDetailsForAdmin_(actor, payload) {
  requireAdmin_(actor);
  checkWriteRateLimit_(actor.employeeId);
  validateAdminSelfUpdate_(
    actor, payload.employeeId, payload.role, payload.active
  );
  var lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    updateEmployeeWithValues_({
      employeeId: payload.employeeId,
      role: payload.role,
      managerId: payload.managerId,
      email: payload.email,
      active: payload.active
    }, { lockHeld: true });
    audit_(actor.employeeId, "employee_updated", payload.employeeId, "admin");
    return json_({ ok: true });
  } finally {
    lock.releaseLock();
  }
}
