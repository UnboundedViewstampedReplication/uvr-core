// @ts-nocheck
export function validate(instance) {
  const e = [];
  if (instance === null || typeof instance !== "object" || Array.isArray(instance)) {
    e.push({instancePath: "", schemaPath: "" + "/properties"});
  } else {
    if (!("applied_slot" in instance)) e.push({instancePath: "", schemaPath: "" + "/properties/applied_slot"});
    else {
      if (typeof instance["applied_slot"] !== "number" || !Number.isInteger(instance["applied_slot"]) || instance["applied_slot"] < 0 || instance["applied_slot"] > 4294967295) e.push({instancePath: "" + "/applied_slot", schemaPath: "" + "/properties/applied_slot" + "/type"});
    }
    if (!("host" in instance)) e.push({instancePath: "", schemaPath: "" + "/properties/host"});
    else {
      if (typeof instance["host"] !== "string") e.push({instancePath: "" + "/host", schemaPath: "" + "/properties/host" + "/type"});
    }
    if (!("journal_b64" in instance)) e.push({instancePath: "", schemaPath: "" + "/properties/journal_b64"});
    else {
      if (typeof instance["journal_b64"] !== "string") e.push({instancePath: "" + "/journal_b64", schemaPath: "" + "/properties/journal_b64" + "/type"});
    }
    if (!("saved_at" in instance)) e.push({instancePath: "", schemaPath: "" + "/properties/saved_at"});
    else {
      if (typeof instance["saved_at"] !== "number" || !Number.isInteger(instance["saved_at"]) || instance["saved_at"] < 0 || instance["saved_at"] > 4294967295) e.push({instancePath: "" + "/saved_at", schemaPath: "" + "/properties/saved_at" + "/type"});
    }
    if (!("seq" in instance)) e.push({instancePath: "", schemaPath: "" + "/properties/seq"});
    else {
      if (typeof instance["seq"] !== "number" || !Number.isInteger(instance["seq"]) || instance["seq"] < 0 || instance["seq"] > 4294967295) e.push({instancePath: "" + "/seq", schemaPath: "" + "/properties/seq" + "/type"});
    }
    for (const k in instance) {
      if (k !== "applied_slot" && k !== "host" && k !== "journal_b64" && k !== "saved_at" && k !== "seq") e.push({instancePath: "" + "/" + k, schemaPath: ""});
    }
  }
  return e;
}
