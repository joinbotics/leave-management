function sendAppliedEmails_(employee, payload) {
  var employees = readRows_("Employees");
  var approver = employees.find(function(candidate) {
    return candidate.employeeId === employee.managerId;
  });
  var subject = "Leave request submitted";
  var body = appliedEmailBody_(payload);
  MailApp.sendEmail(employee.email, subject, body);
  if (approver && approver.email) {
    MailApp.sendEmail(approver.email, subject, body);
  }
}

function appliedEmailBody_(payload) {
  return [
    "A leave request was submitted.",
    "Type: " + payload.type,
    "Dates: " + payload.startDate + " to " + payload.endDate,
    "Days: " + payload.days,
    "Reason: " + payload.reason
  ].join("\n");
}

function sendDecisionEmail_(employee, leave, decision) {
  MailApp.sendEmail(
    employee.email,
    "Leave request " + decision.status,
    decisionEmailBody_(leave, decision)
  );
}

function decisionEmailBody_(leave, decision) {
  return [
    "Your leave request was " + decision.status + ".",
    "Type: " + leave.type,
    "Dates: " + leave.startDate + " to " + leave.endDate,
    "Days: " + leave.days,
    "Decision note: " + (decision.note || "")
  ].join("\n");
}
