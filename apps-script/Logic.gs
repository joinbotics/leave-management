function accruedLeave_(startDate, today) {
  var start;
  if (startDate instanceof Date) {
    start = new Date(Date.UTC(
      startDate.getUTCFullYear(),
      startDate.getUTCMonth(),
      startDate.getUTCDate()
    ));
  } else {
    start = new Date(String(startDate).slice(0, 10) + "T00:00:00Z");
  }
  var end = today ? new Date(today) : new Date();
  if (isNaN(start.getTime()) || end < start) {
    return 0;
  }

  var firstAccrualMonth = new Date(
    Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + 1, 1)
  );
  if (end < firstAccrualMonth) {
    return 0;
  }

  return (
    (end.getUTCFullYear() - firstAccrualMonth.getUTCFullYear()) * 12 +
    end.getUTCMonth() -
    firstAccrualMonth.getUTCMonth() +
    1
  );
}

function calculateBalance_(employee, leaves, today) {
  var annualLeaves = leaves.filter(function(leave) {
    return leave.employeeId === employee.employeeId && leave.type === "annual";
  });
  var used = annualLeaves
    .filter(function(leave) {
      return leave.status === "approved";
    })
    .reduce(function(total, leave) {
      return total + Number(leave.days);
    }, 0);
  var pending = annualLeaves
    .filter(function(leave) {
      return leave.status === "pending";
    })
    .reduce(function(total, leave) {
      return total + Number(leave.days);
    }, 0);
  var accrued = accruedLeave_(employee.accrualStartDate, today);

  return {
    accrued: accrued,
    used: used,
    pending: pending,
    available: accrued - used,
    projected: accrued - used - pending
  };
}

function datesOverlap_(left, right) {
  return left.startDate <= right.endDate &&
    right.startDate <= left.endDate;
}

function hasOverlap_(candidate, leaves) {
  return leaves.some(function(leave) {
    return leave.employeeId === candidate.employeeId &&
      ["rejected", "cancelled"].indexOf(leave.status) < 0 &&
      datesOverlap_(candidate, leave);
  });
}

function validateLeavePayload_(payload) {
  if (!payload || typeof payload !== "object") {
    throw new Error("Invalid request");
  }
  if (["annual", "sick", "unpaid"].indexOf(payload.type) < 0) {
    throw new Error("Invalid request");
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(payload.startDate || "")) ||
      !/^\d{4}-\d{2}-\d{2}$/.test(String(payload.endDate || ""))) {
    throw new Error("Invalid request");
  }
  if (payload.endDate < payload.startDate) {
    throw new Error("Invalid request");
  }
  if (!Number.isFinite(Number(payload.days)) ||
      Number(payload.days) <= 0 ||
      Number(payload.days) % 0.5 !== 0) {
    throw new Error("Invalid request");
  }
  if (String(payload.reason || "").trim().length < 1 ||
      String(payload.reason).length > 1000) {
    throw new Error("Invalid request");
  }
}

function validateEmployeeAssignment_(role, managerId, employees, employeeId) {
  var normalizedRole = String(role || "employee").trim().toLowerCase();
  var normalizedManagerId = String(managerId || "").trim();
  var allowedRoles = ["employee", "approver", "admin"];

  if (allowedRoles.indexOf(normalizedRole) < 0) {
    throw new Error("Role must be employee, approver, or admin");
  }
  if (!normalizedManagerId) {
    return {
      role: normalizedRole,
      managerId: ""
    };
  }

  var manager = employees.find(function(employee) {
    return employee.employeeId === normalizedManagerId &&
      isActiveEmployee_(employee) &&
      employee.employeeId !== employeeId;
  });
  if (!manager) {
    throw new Error("Manager must be an existing active employee");
  }

  return {
    role: normalizedRole,
    managerId: normalizedManagerId
  };
}

function isActiveEmployee_(employee) {
  return employee.active === true ||
    String(employee.active).toUpperCase() === "TRUE";
}

function parseActiveFlag_(value, fallback) {
  var normalized = String(value || "").trim().toLowerCase();
  if (!normalized) {
    return fallback;
  }
  if (normalized === "true" || normalized === "yes") {
    return true;
  }
  if (normalized === "false" || normalized === "no") {
    return false;
  }
  throw new Error("Active must be true or false");
}

function validatePin_(pin) {
  if (!/^\d{6}$/.test(String(pin || "").trim())) {
    throw new Error("PIN must be six digits");
  }
}

function validateAdminActor_(actor) {
  if (!actor || actor.role !== "admin") {
    throw new Error("Unauthorized");
  }
}

function validateUniqueEmployeeId_(employeeId, employees) {
  if (!/^[A-Za-z0-9_-]{1,50}$/.test(String(employeeId || "").trim())) {
    throw new Error("Invalid employee ID or PIN");
  }
  if (employees.some(function(employee) {
    return employee.employeeId === String(employeeId).trim();
  })) {
    throw new Error("Employee already exists");
  }
}

function validateAdminSelfUpdate_(actor, employeeId, role, active) {
  if (!actor || actor.employeeId !== employeeId) {
    return;
  }
  var normalizedRole = String(role || "").trim().toLowerCase();
  var normalizedActive = String(active || "").trim().toLowerCase();
  if ((normalizedRole && normalizedRole !== "admin") ||
      normalizedActive === "false" || normalizedActive === "no") {
    throw new Error("You cannot demote or deactivate yourself");
  }
}

function visibleEmployees_(actor, employees) {
  if (actor.role === "employee") {
    return employees.filter(function(employee) {
      return employee.employeeId === actor.employeeId;
    });
  }
  if (actor.role === "approver") {
    return employees.filter(function(employee) {
      return isActiveEmployee_(employee) &&
        (employee.employeeId === actor.employeeId ||
          employee.managerId === actor.employeeId);
    });
  }
  return employees;
}

function visibleLeaves_(actor, leaves, employees) {
  var visibleEmployees = visibleEmployees_(actor, employees);
  var visibleIds = visibleEmployees.map(function(employee) {
    return employee.employeeId;
  });
  return leaves.filter(function(leave) {
    return visibleIds.indexOf(leave.employeeId) >= 0;
  });
}

function loginAttemptExpired_(attempt, now) {
  if (!attempt || !attempt.firstAt) {
    return true;
  }
  return now - new Date(attempt.firstAt).getTime() >= 15 * 60 * 1000;
}

function nextLoginAttempt_(attempt, now) {
  var count = attempt ? Number(attempt.count) + 1 : 1;
  return {
    count: count,
    firstAt: attempt && attempt.firstAt ? attempt.firstAt : new Date(now),
    lockedUntil: count >= 5 ? new Date(now + 15 * 60 * 1000) : ""
  };
}

function decisionFields_(headers, status, actorId, decidedAt, note) {
  return {
    status: {
      column: headers.indexOf("status") + 1,
      value: status
    },
    decidedBy: {
      column: headers.indexOf("decidedBy") + 1,
      value: actorId
    },
    decidedAt: {
      column: headers.indexOf("decidedAt") + 1,
      value: decidedAt
    },
    decisionNote: {
      column: headers.indexOf("decisionNote") + 1,
      value: note
    }
  };
}

function applyDecisionToRow_(row, headers, status, actorId, decidedAt, note) {
  var next = row.slice();
  var fields = decisionFields_(headers, status, actorId, decidedAt, note);
  Object.keys(fields).forEach(function(fieldName) {
    next[fields[fieldName].column - 1] = fields[fieldName].value;
  });
  return next;
}
