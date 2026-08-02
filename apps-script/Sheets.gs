var TABS = {
  Employees: [
    "employeeId", "name", "email", "role", "managerId", "pinHash",
    "joinDate", "accrualStartDate", "active", "createdAt"
  ],
  Leaves: [
    "leaveId", "employeeId", "type", "startDate", "endDate", "days",
    "reason", "status", "appliedAt", "decidedBy", "decidedAt", "decisionNote"
  ],
  AuditLog: ["timestamp", "actorEmployeeId", "action", "targetId", "details"],
  Sessions: ["token", "employeeId", "role", "expiresAt"],
  LoginAttempts: ["employeeId", "count", "firstAt", "lockedUntil"]
};

function spreadsheet_() {
  var id = PropertiesService.getScriptProperties()
    .getProperty("SPREADSHEET_ID");
  if (id) {
    return SpreadsheetApp.openById(id);
  }
  var active = SpreadsheetApp.getActive();
  if (active) {
    return active;
  }
  throw new Error("Spreadsheet is not configured");
}

function setupSheets() {
  var spreadsheet = spreadsheet_();
  Object.keys(TABS).forEach(function(tabName) {
    var sheet = spreadsheet.getSheetByName(tabName);
    if (!sheet) {
      sheet = spreadsheet.insertSheet(tabName);
    }
    if (sheet.getLastRow() === 0) {
      sheet.appendRow(TABS[tabName]);
    }
  });
}

function readRows_(tabName) {
  var sheet = spreadsheet_().getSheetByName(tabName);
  if (!sheet || sheet.getLastRow() < 2) {
    return [];
  }

  var values = sheet.getDataRange().getValues();
  return values.slice(1).map(function(row) {
    var object = {};
    TABS[tabName].forEach(function(header, index) {
      object[header] = normalizeCell_(tabName, header, row[index]);
    });
    return object;
  });
}

function appendRow_(tabName, values) {
  spreadsheet_().getSheetByName(tabName).appendRow(values);
}

function normalizeCell_(tabName, header, value) {
  var dateHeaders = {
    Employees: ["joinDate", "accrualStartDate"],
    Leaves: ["startDate", "endDate"],
  };
  var datetimeHeaders = {
    Employees: ["createdAt"],
    Leaves: ["appliedAt", "decidedAt"],
    AuditLog: ["timestamp"],
    Sessions: ["expiresAt"],
    LoginAttempts: ["firstAt", "lockedUntil"]
  };

  if ((dateHeaders[tabName] || []).indexOf(header) >= 0) {
    return toIsoDate_(value);
  }
  if ((datetimeHeaders[tabName] || []).indexOf(header) >= 0) {
    return toIsoDateTime_(value);
  }
  return value;
}

function isDateValue_(value) {
  return value instanceof Date ||
    Object.prototype.toString.call(value) === "[object Date]";
}

function toIsoDate_(value) {
  if (isDateValue_(value)) {
    return Utilities.formatDate(
      value,
      Session.getScriptTimeZone(),
      "yyyy-MM-dd"
    );
  }
  var stringValue = String(value || "");
  var match = stringValue.match(/^(\d{4}-\d{2}-\d{2})/);
  return match ? match[1] : stringValue;
}

function toIsoDateTime_(value) {
  if (isDateValue_(value)) {
    return Utilities.formatDate(
      value,
      Session.getScriptTimeZone(),
      "yyyy-MM-dd'T'HH:mm:ssXXX"
    );
  }
  return String(value || "");
}

function audit_(actorId, action, targetId, details) {
  appendRow_("AuditLog", [
    new Date(),
    actorId,
    action,
    targetId,
    String(details || "").slice(0, 500)
  ]);
}

function setSpreadsheetIdValue_(id) {
  var value = String(id || "").trim();
  if (!/^[A-Za-z0-9_-]{10,200}$/.test(value)) {
    throw new Error("Invalid spreadsheet ID");
  }
  PropertiesService.getScriptProperties()
    .setProperty("SPREADSHEET_ID", value);
}

function setSpreadsheetId() {
  var ui = editorUi_();
  if (ui) {
    setSpreadsheetIdValue_(ui.prompt(
      "Spreadsheet ID"
    ).getResponseText());
    return;
  }

  var properties = PropertiesService.getScriptProperties();
  var pending = properties.getProperty("PENDING_SPREADSHEET_ID");
  if (!pending) {
    throw new Error(
      "Set PENDING_SPREADSHEET_ID in Script Properties before running setSpreadsheetId"
    );
  }
  try {
    setSpreadsheetIdValue_(pending);
  } finally {
    properties.deleteProperty("PENDING_SPREADSHEET_ID");
  }
}
