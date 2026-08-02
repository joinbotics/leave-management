function applyLeave_(actor, payload) {
  validateLeavePayload_(payload);

  var lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    var leaves = readRows_("Leaves");
    var candidate = {
      employeeId: actor.employeeId,
      startDate: payload.startDate,
      endDate: payload.endDate
    };
    if (hasOverlap_(candidate, leaves)) {
      throw new Error("Leave dates overlap an existing request");
    }

    var leaveId = Utilities.getUuid();
    appendRow_("Leaves", [
      leaveId,
      actor.employeeId,
      payload.type,
      payload.startDate,
      payload.endDate,
      Number(payload.days),
      String(payload.reason).trim(),
      "pending",
      new Date(),
      "",
      "",
      ""
    ]);
    audit_(actor.employeeId, "leave_applied", leaveId, payload.type);
    sendAppliedEmails_(actor, payload);
    return json_({ ok: true, leaveId: leaveId });
  } finally {
    lock.releaseLock();
  }
}

function decideLeave_(actor, payload) {
  if (!/^[A-Za-z0-9_-]{1,100}$/.test(String(payload.leaveId || "")) ||
      ["approved", "rejected"].indexOf(payload.status) < 0 ||
      String(payload.note || "").length > 1000) {
    throw new Error("Invalid request");
  }

  var lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    var leaves = readRows_("Leaves");
    var employees = readRows_("Employees");
    var leaveIndex = leaves.findIndex(function(leave) {
      return leave.leaveId === payload.leaveId;
    });
    var leave = leaves[leaveIndex];
    var requester = leave && employees.find(function(employee) {
      return employee.employeeId === leave.employeeId;
    });

    if (!leave || leave.status !== "pending" || !requester ||
        requester.employeeId === actor.employeeId ||
        (actor.role === "approver" && requester.managerId !== actor.employeeId) ||
        ["approver", "admin"].indexOf(actor.role) < 0) {
      throw new Error("Unauthorized");
    }

    var row = leaveIndex + 2;
    var sheet = spreadsheet_().getSheetByName("Leaves");
    var fields = decisionFields_(
        TABS.Leaves,
        payload.status,
        actor.employeeId,
        new Date(),
        String(payload.note || "").trim()
      );
    Object.keys(fields).forEach(function(fieldName) {
      sheet.getRange(row, fields[fieldName].column)
        .setValue(fields[fieldName].value);
    });
    audit_(actor.employeeId, "leave_" + payload.status, leave.leaveId, "decision");
    sendDecisionEmail_(requester, leave, payload);
    return json_({ ok: true });
  } finally {
    lock.releaseLock();
  }
}
