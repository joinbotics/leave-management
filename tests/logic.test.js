import { createHmac, pbkdf2Sync, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { createContext, runInContext } from "node:vm";
import { describe, expect, it } from "vitest";

function loadScript(path, extra = {}) {
  const source = readFileSync(path, "utf8");
  const context = createContext({ ...extra });
  runInContext(source, context);
  return context;
}

const logic = loadScript("apps-script/Logic.gs");
const sheets = loadScript("apps-script/Sheets.gs", {
  Utilities: {
    formatDate(value, timezone, format) {
      const date = new Date(value);
      if (format === "yyyy-MM-dd") {
        return date.toISOString().slice(0, 10);
      }
      return date.toISOString().replace(/\.\d{3}Z$/, "Z");
    }
  },
  Session: {
    getScriptTimeZone() {
      return "UTC";
    }
  }
});
const utilities = {
  getUuid: randomUUID,
  computeHmacSha256Signature(value, key) {
    const valueIsBytes = Array.isArray(value);
    const keyIsBytes = Array.isArray(key);
    if (valueIsBytes !== keyIsBytes) {
      throw new TypeError("HMAC arguments must both be strings or byte arrays");
    }
    const message = Buffer.from(valueIsBytes ? value : String(value));
    const secret = Buffer.from(keyIsBytes ? key : String(key));
    return [...createHmac("sha256", secret).update(message).digest()];
  },
  newBlob(value) {
    return {
      getBytes() {
        return [...Buffer.from(String(value))];
      }
    };
  },
  base64Encode(value) {
    return Buffer.from(value).toString("base64");
  },
  base64Decode(value) {
    return [...Buffer.from(value, "base64")];
  }
};
const auth = loadScript("apps-script/Auth.gs", { Utilities: utilities });
const email = loadScript("apps-script/Email.gs");
const configuredSpreadsheet = { name: "configured" };
let configuredId = "sheet-from-properties";
let openedId;
const spreadsheetConfig = loadScript("apps-script/Sheets.gs", {
  PropertiesService: {
    getScriptProperties() {
      return {
        getProperty() {
          return configuredId;
        }
      };
    }
  },
  SpreadsheetApp: {
    openById(id) {
      openedId = id;
      return configuredSpreadsheet;
    },
    getActive() {
      return { name: "active" };
    }
  }
});

const employee = {
  employeeId: "employee-1",
  accrualStartDate: "2024-01-20"
};

function leave(overrides = {}) {
  return {
    employeeId: "employee-1",
    type: "annual",
    status: "approved",
    startDate: "2024-02-02",
    endDate: "2024-02-03",
    days: 2,
    ...overrides
  };
}

describe("shipped Apps Script logic", () => {
  it("accrues on the first day after a mid-month start", () => {
    expect(logic.accruedLeave_(new Date("2024-01-20T12:00:00Z"),
      new Date("2024-01-20"))).toBe(0);
    expect(logic.accruedLeave_("2024-01-20", new Date("2024-02-01"))).toBe(1);
    expect(logic.accruedLeave_("2024-01-20", new Date("2024-03-01"))).toBe(2);
  });

  it("handles future and same-day starts", () => {
    expect(logic.accruedLeave_("2025-01-01", new Date("2024-12-31"))).toBe(0);
    expect(logic.accruedLeave_("2024-01-01", new Date("2024-01-01"))).toBe(0);
    expect(logic.accruedLeave_("2024-01-01", new Date("2024-02-01"))).toBe(1);
  });

  it("computes negative available and projected balances", () => {
    const result = logic.calculateBalance_(
      employee,
      [leave({ days: 3 }), leave({ status: "pending", days: 2 })],
      new Date("2024-03-01")
    );
    expect(result).toEqual({
      accrued: 2,
      used: 3,
      pending: 2,
      available: -1,
      projected: -3
    });
  });

  it("treats touching dates as overlap but adjacent dates as separate", () => {
    expect(logic.hasOverlap_(
      { employeeId: "employee-1", startDate: "2024-02-03", endDate: "2024-02-04" },
      [leave()]
    )).toBe(true);
    expect(logic.hasOverlap_(
      { employeeId: "employee-1", startDate: "2024-02-04", endDate: "2024-02-05" },
      [leave()]
    )).toBe(false);
  });

  it("filters leaves by role", () => {
    const employees = [
      { employeeId: "approver", role: "approver", managerId: "", active: true },
      { employeeId: "report", role: "employee", managerId: "approver", active: true },
      { employeeId: "other", role: "employee", managerId: "someone-else", active: true }
    ];
    const leaves = [
      leave({ employeeId: "approver" }),
      leave({ employeeId: "report" }),
      leave({ employeeId: "other" })
    ];
    expect(logic.visibleLeaves_(
      { employeeId: "report", role: "employee" }, leaves, employees
    )).toHaveLength(1);
    expect(logic.visibleLeaves_(
      { employeeId: "approver", role: "approver" }, leaves, employees
    )).toHaveLength(2);
    expect(logic.visibleLeaves_(
      { employeeId: "admin", role: "admin" }, leaves, employees
    )).toHaveLength(3);
  });

  it("enforces a 15-minute lockout window and resets after success/window expiry", () => {
    const first = new Date("2024-01-01T00:00:00Z").getTime();
    let attempt = null;
    for (let count = 0; count < 5; count += 1) {
      attempt = logic.nextLoginAttempt_(attempt, first + count);
    }
    expect(attempt.count).toBe(5);
    expect(attempt.lockedUntil.getTime()).toBe(first + 15 * 60 * 1000 + 4);
    expect(logic.loginAttemptExpired_(attempt, first + 14 * 60 * 1000))
      .toBe(false);
    expect(logic.loginAttemptExpired_(
      { firstAt: new Date(first) },
      first + 15 * 60 * 1000
    )).toBe(true);
    expect(logic.nextLoginAttempt_(null, first).count).toBe(1);
  });

  it("rejects invalid leave payloads", () => {
    expect(() => logic.validateLeavePayload_({
      type: "annual",
      startDate: "2024-02-02",
      endDate: "2024-02-01",
      days: 1,
      reason: "x"
    })).toThrow();
    expect(() => logic.validateLeavePayload_({
      type: "annual",
      startDate: "2024-02-01",
      endDate: "2024-02-02",
      days: 0.25,
      reason: "x"
    })).toThrow();
  });

  it("validates employee roles and active managers", () => {
    const employees = [
      { employeeId: "manager", active: true },
      { employeeId: "inactive", active: false }
    ];
    expect(logic.validateEmployeeAssignment_(
      "", "", employees, "new-employee"
    )).toEqual({ role: "employee", managerId: "" });
    expect(logic.validateEmployeeAssignment_(
      "approver", "manager", employees, "new-employee"
    )).toEqual({ role: "approver", managerId: "manager" });
    expect(() => logic.validateEmployeeAssignment_(
      "invalid", "", employees, "new-employee"
    )).toThrow();
    expect(() => logic.validateEmployeeAssignment_(
      "employee", "inactive", employees, "new-employee"
    )).toThrow();
    expect(() => logic.validateEmployeeAssignment_(
      "employee", "new-employee",
      [...employees, { employeeId: "new-employee", active: true }],
      "new-employee"
    )).toThrow();
    expect(logic.parseActiveFlag_("", true)).toBe(true);
    expect(logic.parseActiveFlag_("false", true)).toBe(false);
    expect(() => logic.parseActiveFlag_("maybe", true)).toThrow();
  });

  it("validates admin management authorization and input rules", () => {
    expect(() => logic.validateAdminActor_({
      role: "employee"
    })).toThrow("Unauthorized");
    expect(() => logic.validateAdminActor_({
      role: "approver"
    })).toThrow("Unauthorized");
    expect(() => logic.validateAdminActor_({
      role: "admin"
    })).not.toThrow();
    expect(() => logic.validateAdminSelfUpdate_(
      { employeeId: "admin-1" }, "admin-1", "employee", "true"
    )).toThrow("You cannot demote or deactivate yourself");
    expect(() => logic.validateAdminSelfUpdate_(
      { employeeId: "admin-1" }, "admin-1", "admin", "false"
    )).toThrow("You cannot demote or deactivate yourself");
    expect(() => logic.validateUniqueEmployeeId_(
      "existing", [{ employeeId: "existing" }]
    )).toThrow("Employee already exists");
    expect(() => logic.validatePin_("12345")).toThrow("PIN must be six digits");
    expect(() => logic.validatePin_("123456")).not.toThrow();
  });

  it("hashes, verifies, and rejects tampered PIN hashes", () => {
    const hash = auth.hashPin_("123456");
    expect(auth.verifyPin_("123456", hash)).toBe(true);
    expect(auth.verifyPin_("000000", hash)).toBe(false);
    expect(auth.verifyPin_("123456", `${hash}tampered`)).toBe(false);
  });

  it("matches Node's RFC 2898 PBKDF2-SHA256 vector", () => {
    const password = "correct horse battery staple";
    const salt = [0, 1, 2, 3, 254, 255];
    const iterations = 7;
    const expected = [...pbkdf2Sync(
      Buffer.from(password),
      Buffer.from(salt),
      iterations,
      32,
      "sha256"
    )];
    expect(auth.pbkdf2_(password, salt, iterations)).toEqual(expected);
  });

  it("keeps special characters literal in plain-text email bodies", () => {
    const body = email.appliedEmailBody_({
      type: "annual",
      startDate: "2024-02-01",
      endDate: "2024-02-02",
      days: 1,
      reason: "A & B < C's"
    });
    expect(body).toContain("Reason: A & B < C's");
    expect(body).not.toContain("&amp;");
    expect(body).not.toContain("&#39;");
  });

  it("derives decision columns and preserves unrelated leave fields", () => {
    const headers = [
      "leaveId", "employeeId", "type", "startDate", "endDate", "days",
      "reason", "status", "appliedAt", "decidedBy", "decidedAt", "decisionNote"
    ];
    const row = [
      "leave-1", "employee-1", "annual", "2024-02-01", "2024-02-02",
      1, "Reason", "pending", "2024-01-01T10:00:00Z", "", "", ""
    ];
    const decided = logic.applyDecisionToRow_(
      row,
      headers,
      "approved",
      "manager-1",
      "2024-02-03T10:00:00Z",
      "Looks good"
    );
    expect(decided).toEqual([
      "leave-1", "employee-1", "annual", "2024-02-01", "2024-02-02",
      1, "Reason", "approved", "2024-01-01T10:00:00Z",
      "manager-1", "2024-02-03T10:00:00Z", "Looks good"
    ]);
    const fields = logic.decisionFields_(
      headers,
      "approved",
      "manager-1",
      "2024-02-03T10:00:00Z",
      "Looks good"
    );
    expect(fields.status.column).toBe(8);
    expect(fields.decidedBy.column).toBe(10);
    expect(fields.decidedAt.column).toBe(11);
    expect(fields.decisionNote.column).toBe(12);
    expect(fields.status.value).toBe("approved");
    expect(fields.decidedBy.value).toBe("manager-1");
    expect(fields.decidedAt.value).toBe("2024-02-03T10:00:00Z");
    expect(fields.decisionNote.value).toBe("Looks good");
  });

  it("normalizes Sheets date and datetime values", () => {
    expect(sheets.toIsoDate_(new Date("2024-05-01T15:00:00Z")))
      .toBe("2024-05-01");
    expect(sheets.toIsoDate_("2024-05-01T15:00:00.000Z"))
      .toBe("2024-05-01");
    expect(sheets.toIsoDateTime_(new Date("2024-05-01T15:00:00Z")))
      .toBe("2024-05-01T15:00:00Z");
  });

  it("resolves a configured spreadsheet before the active spreadsheet", () => {
    expect(spreadsheetConfig.spreadsheet_()).toBe(configuredSpreadsheet);
    expect(openedId).toBe("sheet-from-properties");
    configuredId = "";
    expect(spreadsheetConfig.spreadsheet_()).toEqual({ name: "active" });
  });

  it("rejects spreadsheet access when neither configuration exists", () => {
    const missing = loadScript("apps-script/Sheets.gs", {
      PropertiesService: {
        getScriptProperties() {
          return { getProperty: () => "" };
        }
      },
      SpreadsheetApp: {
        getActive() {
          return null;
        }
      }
    });
    expect(() => missing.spreadsheet_())
      .toThrow("Spreadsheet is not configured");
  });

  it("reads and deletes standalone provisioning properties on success", () => {
    const stored = {
      PENDING_EMPLOYEE_ID: "employee-1",
      PENDING_PIN: "123456",
      PENDING_NAME: "Employee",
      PENDING_EMAIL: "employee@example.com"
    };
    const deleted = [];
    const setupAuth = loadScript("apps-script/Auth.gs", {
      PropertiesService: {
        getScriptProperties() {
          return {
            getProperty(key) {
              return stored[key] || "";
            },
            deleteProperty(key) {
              deleted.push(key);
            }
          };
        }
      }
    });
    let received;
    setupAuth.withPendingProperties_("addEmployee", (values) => {
      received = values;
    });
    expect(received).toMatchObject({
      employeeId: "employee-1",
      pin: "123456",
      name: "Employee"
    });
    expect(deleted).toEqual([
      "PENDING_PIN",
      "PENDING_EMPLOYEE_ID",
      "PENDING_NAME",
      "PENDING_EMAIL",
      "PENDING_ROLE",
      "PENDING_MANAGER_ID",
      "PENDING_JOIN_DATE"
    ]);
  });

  it("deletes standalone provisioning properties when provisioning throws", () => {
    const deleted = [];
    const setupAuth = loadScript("apps-script/Auth.gs", {
      PropertiesService: {
        getScriptProperties() {
          return {
            getProperty() {
              return "temporary";
            },
            deleteProperty(key) {
              deleted.push(key);
            }
          };
        }
      }
    });
    expect(() => setupAuth.withPendingProperties_("setPin", () => {
      throw new Error("provisioning failed");
  })).toThrow("provisioning failed");
  expect(deleted).toEqual(["PENDING_PIN"]);
  });

  it("reports missing standalone provisioning properties by key", () => {
    const setupAuth = loadScript("apps-script/Auth.gs", {
      PropertiesService: {
        getScriptProperties() {
          return {
            getProperty() {
              return "";
            },
            deleteProperty() {}
          };
        }
      }
    });
    expect(() => setupAuth.withPendingProperties_("addEmployee", () => {}))
      .toThrow(
        "Missing script properties: PENDING_EMPLOYEE_ID, PENDING_PIN, " +
        "PENDING_NAME, PENDING_EMAIL"
      );
  });

  it("retains non-secret provisioning properties after failure", () => {
    const stored = {
      PENDING_EMPLOYEE_ID: "employee-1",
      PENDING_PIN: "123456",
      PENDING_NAME: "Employee",
      PENDING_EMAIL: "employee@example.com"
    };
    const deleted = [];
    const setupAuth = loadScript("apps-script/Auth.gs", {
      PropertiesService: {
        getScriptProperties() {
          return {
            getProperty(key) {
              return stored[key] || "";
            },
            deleteProperty(key) {
              deleted.push(key);
            }
          };
        }
      }
    });
    expect(() => setupAuth.withPendingProperties_("addEmployee", () => {
      throw new Error("provisioning failed");
    })).toThrow("provisioning failed");
    expect(deleted).toEqual(["PENDING_PIN"]);
  });
});
