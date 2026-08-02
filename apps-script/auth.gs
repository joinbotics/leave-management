var PBKDF2_ITERATIONS = 10000;

function hashPin_(pin) {
  var salt = Utilities.computeHmacSha256Signature(
    Utilities.getUuid(),
    Utilities.getUuid()
  );
  var derivedKey = pbkdf2_(String(pin), salt, PBKDF2_ITERATIONS);
  return [
    "pbkdf2-sha256",
    PBKDF2_ITERATIONS,
    Utilities.base64Encode(salt),
    Utilities.base64Encode(derivedKey)
  ].join("$");
}

function verifyPin_(pin, storedHash) {
  var parts = String(storedHash || "").split("$");
  if (parts.length !== 4 || parts[0] !== "pbkdf2-sha256") {
    return false;
  }

  var iterations = Number(parts[1]);
  if (!Number.isInteger(iterations) || iterations < 1000 || iterations > 1000000) {
    return false;
  }

  try {
    var salt = Utilities.base64Decode(parts[2]);
    var expected = Utilities.base64Decode(parts[3]);
    if (Utilities.base64Encode(salt) !== parts[2] ||
        Utilities.base64Encode(expected) !== parts[3]) {
      return false;
    }
    var actual = pbkdf2_(String(pin), salt, iterations);
    var difference = expected.length ^ actual.length;
    var length = Math.max(expected.length, actual.length);

    for (var index = 0; index < length; index += 1) {
      difference |= (expected[index] || 0) ^ (actual[index] || 0);
    }
    return difference === 0;
  } catch (error) {
    return false;
  }
}

function pbkdf2_(password, salt, iterations) {
  var block = salt.concat([0, 0, 0, 1]);
  var passwordBytes = Utilities.newBlob(String(password)).getBytes();
  var current = Utilities.computeHmacSha256Signature(block, passwordBytes);
  var output = current.slice();

  for (var index = 1; index < iterations; index += 1) {
    current = Utilities.computeHmacSha256Signature(current, passwordBytes);
    for (var byteIndex = 0; byteIndex < output.length; byteIndex += 1) {
      output[byteIndex] ^= current[byteIndex];
    }
  }
  return output;
}

function requireSession_(token) {
  var sessions = readRows_("Sessions");
  var session = sessions.find(function(row) {
    return row.token === String(token || "") &&
      new Date(row.expiresAt).getTime() > Date.now();
  });
  if (!session) {
    throw new Error("Unauthorized");
  }

  var employee = readRows_("Employees").find(function(row) {
    return row.employeeId === session.employeeId &&
      isActiveEmployee_(row) &&
      row.role === session.role;
  });
  if (!employee) {
    throw new Error("Unauthorized");
  }
  return employee;
}

function login_(payload) {
  var employeeId = String(payload.employeeId || "");
  var pin = String(payload.pin || "");
  if (!/^[A-Za-z0-9_-]{1,50}$/.test(employeeId) ||
      !/^\d{6}$/.test(pin)) {
    return json_({ ok: false, error: "Invalid credentials" });
  }

  var lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    purgeStaleSecurityRows_();
    var attempts = readRows_("LoginAttempts");
    var attempt = attempts.find(function(row) {
      return row.employeeId === employeeId;
    });
    var now = Date.now();

    if (attempt && new Date(attempt.lockedUntil).getTime() > now) {
      return json_({ ok: false, error: "Invalid credentials" });
    }
    if (attempt && loginAttemptExpired_(attempt, now)) {
      removeRow_("LoginAttempts", attempts.indexOf(attempt) + 2);
      attempt = null;
    }

    var employee = readRows_("Employees").find(function(row) {
      return row.employeeId === employeeId;
    });
    var valid = employee &&
      isActiveEmployee_(employee) &&
      verifyPin_(pin, employee.pinHash);

    if (!valid) {
      recordFailedLogin_(employeeId, attempt);
      return json_({ ok: false, error: "Invalid credentials" });
    }

    if (attempt) {
      removeRow_("LoginAttempts", attempts.indexOf(attempt) + 2);
    }

    var token = Utilities.getUuid() + Utilities.getUuid().replace(/-/g, "");
    appendRow_("Sessions", [
      token,
      employee.employeeId,
      employee.role,
      new Date(now + 8 * 60 * 60 * 1000)
    ]);
    return json_({
      ok: true,
      token: token,
      role: employee.role,
      employeeId: employee.employeeId
    });
  } finally {
    lock.releaseLock();
  }
}

function recordFailedLogin_(employeeId, attempt) {
  var now = new Date();
  var sheet = spreadsheet_().getSheetByName("LoginAttempts");
  var next = nextLoginAttempt_(attempt, now.getTime());
  if (!attempt) {
    sheet.appendRow([employeeId, next.count, next.firstAt, next.lockedUntil]);
    return;
  }

  var rows = readRows_("LoginAttempts");
  var rowIndex = rows.indexOf(attempt) + 2;
  sheet.getRange(rowIndex, 2, 1, 3).setValues([[
    next.count,
    next.firstAt,
    next.lockedUntil
  ]]);
}

function removeRow_(tabName, rowIndex) {
  spreadsheet_().getSheetByName(tabName).deleteRow(rowIndex);
}

function editorUi_() {
  try {
    return SpreadsheetApp.getUi();
  } catch (error) {
    return null;
  }
}

function pendingPropertyKeys_(action) {
  var fields = {
    addEmployee: {
      employeeId: "PENDING_EMPLOYEE_ID",
      pin: "PENDING_PIN",
      name: "PENDING_NAME",
      email: "PENDING_EMAIL",
      role: "PENDING_ROLE",
      managerId: "PENDING_MANAGER_ID",
      joinDate: "PENDING_JOIN_DATE"
    },
    setPin: {
      employeeId: "PENDING_EMPLOYEE_ID",
      pin: "PENDING_PIN"
    },
    updateEmployee: {
      employeeId: "PENDING_EMPLOYEE_ID",
      role: "PENDING_ROLE",
      managerId: "PENDING_MANAGER_ID",
      email: "PENDING_EMAIL",
      active: "PENDING_ACTIVE"
    }
  };
  return fields[action];
}

function requiredPendingPropertyKeys_(action) {
  var required = {
    addEmployee: ["PENDING_EMPLOYEE_ID", "PENDING_PIN", "PENDING_NAME",
      "PENDING_EMAIL"],
    setPin: ["PENDING_EMPLOYEE_ID", "PENDING_PIN"],
    updateEmployee: ["PENDING_EMPLOYEE_ID"]
  };
  return required[action] || null;
}

function withPendingProperties_(action, callback) {
  var keys = pendingPropertyKeys_(action);
  if (!keys) {
    throw new Error("Invalid provisioning action");
  }
  var properties = PropertiesService.getScriptProperties();
  var values = {};
  var succeeded = false;
  Object.keys(keys).forEach(function(field) {
    values[field] = properties.getProperty(keys[field]) || "";
  });
  try {
    var required = requiredPendingPropertyKeys_(action);
    var missing = required.filter(function(key) {
      return !String(properties.getProperty(key) || "").trim();
    });
    if (missing.length) {
      throw new Error("Missing script properties: " + missing.join(", "));
    }
    var result = callback(values);
    succeeded = true;
    return result;
  } finally {
    properties.deleteProperty("PENDING_PIN");
    if (succeeded) {
      Object.keys(keys).forEach(function(field) {
        if (keys[field] !== "PENDING_PIN") {
          properties.deleteProperty(keys[field]);
        }
      });
    }
  }
}

function showProvisioningStatus() {
  var properties = PropertiesService.getScriptProperties();
  var pendingKeys = [
    "PENDING_EMPLOYEE_ID", "PENDING_PIN", "PENDING_NAME",
    "PENDING_EMAIL", "PENDING_ROLE", "PENDING_MANAGER_ID",
    "PENDING_JOIN_DATE", "PENDING_ACTIVE"
  ];
  pendingKeys.forEach(function(key) {
    var value = properties.getProperty(key) || "";
    if (key === "PENDING_PIN") {
      console.log(key + ": " + (value ? "set (length " + value.length + ")" : "missing"));
    } else {
      console.log(key + ": " + (value ? "set" : "missing"));
    }
  });

  var spreadsheetId = properties.getProperty("SPREADSHEET_ID") || "";
  console.log("SPREADSHEET_ID: " + (spreadsheetId ? "configured" : "missing"));
  try {
    var spreadsheet = spreadsheet_();
    console.log("Spreadsheet opens: yes");
    Object.keys(TABS).forEach(function(tabName) {
      console.log("Tab " + tabName + ": " +
        (spreadsheet.getSheetByName(tabName) ? "present" : "missing"));
    });
    console.log("Employees: " + readRows_("Employees").length);
  } catch (error) {
    console.log("Spreadsheet opens: no");
    console.log("Spreadsheet diagnostic: " + String(error.message || error));
  }
}

function addEmployee() {
  var ui = editorUi_();
  if (!ui) {
    return withPendingProperties_("addEmployee", addEmployeeWithValues_);
  }
  return addEmployeeWithValues_({
    employeeId: ui.prompt("Employee ID").getResponseText(),
    pin: ui.prompt("6-digit PIN").getResponseText(),
    name: ui.prompt("Name").getResponseText(),
    email: ui.prompt("Email").getResponseText(),
    role: ui.prompt(
      "Role (employee, approver, admin; blank for employee)"
    ).getResponseText(),
    managerId: ui.prompt(
      "Manager ID (optional; must be an active employee)"
    ).getResponseText(),
    joinDate: ui.prompt(
      "Join date (YYYY-MM-DD; leave blank for today)"
    ).getResponseText()
  });
}

function addEmployeeWithValues_(values, options) {
  var employeeId = String(values.employeeId || "").trim();
  var pin = String(values.pin || "").trim();
  if (!/^[A-Za-z0-9_-]{1,50}$/.test(employeeId)) {
    throw new Error("Employee ID must be 1-50 letters, digits, _ or -");
  }
  validatePin_(pin);

  var name = String(values.name || "").trim();
  var email = String(values.email || "").trim();
  var role = String(values.role || "").trim();
  var managerId = String(values.managerId || "").trim();
  var joinDateInput = String(values.joinDate || "").trim();
  var joinDate = joinDateInput || Utilities.formatDate(
    new Date(),
    Session.getScriptTimeZone(),
    "yyyy-MM-dd"
  );
  if (!/^\d{4}-\d{2}-\d{2}$/.test(joinDate)) {
    throw new Error("Join date must be YYYY-MM-DD");
  }
  var lock = options && options.lockHeld ? null : LockService.getScriptLock();
  if (lock) {
    lock.waitLock(10000);
  }
  try {
    var employees = readRows_("Employees");
    validateUniqueEmployeeId_(employeeId, employees);
    var assignment = validateEmployeeAssignment_(
      role,
      managerId,
      employees,
      employeeId
    );
    appendRow_("Employees", [
      employeeId, name, email, assignment.role, assignment.managerId, hashPin_(pin),
      joinDate, joinDate, true, new Date()
    ]);
  } finally {
    if (lock) {
      lock.releaseLock();
    }
  }
}

function setPin() {
  var ui = editorUi_();
  if (!ui) {
    return withPendingProperties_("setPin", setPinWithValues_);
  }
  return setPinWithValues_({
    employeeId: ui.prompt("Employee ID").getResponseText(),
    pin: ui.prompt("6-digit PIN").getResponseText()
  });
}

function setPinWithValues_(values, options) {
  var employeeId = String(values.employeeId || "").trim();
  var pin = String(values.pin || "").trim();
  validatePin_(pin);

  var lock = options && options.lockHeld ? null : LockService.getScriptLock();
  if (lock) {
    lock.waitLock(10000);
  }
  try {
    var employees = readRows_("Employees");
    var index = employees.findIndex(function(employee) {
      return employee.employeeId === employeeId;
    });
    if (index < 0) {
      throw new Error("Employee not found");
    }
    spreadsheet_().getSheetByName("Employees")
      .getRange(index + 2, 6)
      .setValue(hashPin_(pin));
  } finally {
    if (lock) {
      lock.releaseLock();
    }
  }
}

function updateEmployee() {
  var ui = editorUi_();
  if (!ui) {
    return withPendingProperties_("updateEmployee", updateEmployeeWithValues_);
  }
  var employeeId = ui.prompt("Employee ID").getResponseText();
  var current = readRows_("Employees").find(function(employee) {
    return employee.employeeId === employeeId.trim();
  });
  if (!current) {
    throw new Error("Employee not found");
  }
  return updateEmployeeWithValues_({
    employeeId: employeeId,
    role: ui.prompt(
      "Role (employee, approver, admin; blank keeps " + current.role + ")"
    ).getResponseText(),
    managerId: ui.prompt(
      "Manager ID (blank keeps current; enter NONE to clear)"
    ).getResponseText(),
    email: ui.prompt("Email (blank keeps current)").getResponseText(),
    active: ui.prompt(
      "Active? (true/false; blank keeps current)"
    ).getResponseText()
  });
}

function updateEmployeeWithValues_(values, options) {
  var employeeId = String(values.employeeId || "").trim();
  var lock = options && options.lockHeld ? null : LockService.getScriptLock();
  if (lock) {
    lock.waitLock(10000);
  }
  try {
    var employees = readRows_("Employees");
    var index = employees.findIndex(function(employee) {
      return employee.employeeId === employeeId;
    });
    if (index < 0) {
      throw new Error("Employee not found");
    }

    var current = employees[index];
    var role = String(values.role || "").trim() || current.role;
    var managerId = String(values.managerId || "").trim();
    managerId = managerId.toUpperCase() === "NONE"
      ? ""
      : managerId || current.managerId;
    var email = String(values.email || "").trim() || current.email;
    var activeInput = String(values.active || "").trim();
    var active = parseActiveFlag_(activeInput, current.active);
    var assignment = validateEmployeeAssignment_(
      role,
      managerId,
      employees,
      employeeId
    );

    var sheet = spreadsheet_().getSheetByName("Employees");
    var row = index + 2;
    sheet.getRange(row, TABS.Employees.indexOf("email") + 1).setValue(email);
    sheet.getRange(row, TABS.Employees.indexOf("role") + 1)
      .setValue(assignment.role);
    sheet.getRange(row, TABS.Employees.indexOf("managerId") + 1)
      .setValue(assignment.managerId);
    sheet.getRange(row, TABS.Employees.indexOf("active") + 1)
      .setValue(active);
  } finally {
    if (lock) {
      lock.releaseLock();
    }
  }
}

function checkWriteRateLimit_(employeeId) {
  var cache = CacheService.getScriptCache();
  var key = "writes_" + employeeId;
  var count = Number(cache.get(key) || 0);
  if (count >= 30) {
    throw new Error("Too many requests");
  }
  cache.put(key, String(count + 1), 60);
}

function measurePinHashCost() {
  var started = Date.now();
  hashPin_("000000");
  var elapsed = Date.now() - started;
  console.log("PBKDF2 hash milliseconds: " + elapsed);
}
