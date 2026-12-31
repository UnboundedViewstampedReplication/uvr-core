// @ts-nocheck
export function validate(instance) {
  const e = [];
  if (instance === null || typeof instance !== "object" || Array.isArray(instance)) {
    e.push({instancePath: "", schemaPath: "" + "/properties"});
  } else {
    if (!("contract" in instance)) e.push({instancePath: "", schemaPath: "" + "/properties/contract"});
    else {
      if (typeof instance["contract"] !== "string") e.push({instancePath: "" + "/contract", schemaPath: "" + "/properties/contract" + "/type"});
    }
    if (!("first_seq" in instance)) e.push({instancePath: "", schemaPath: "" + "/properties/first_seq"});
    else {
      if (typeof instance["first_seq"] !== "number" || !Number.isInteger(instance["first_seq"]) || instance["first_seq"] < 0 || instance["first_seq"] > 4294967295) e.push({instancePath: "" + "/first_seq", schemaPath: "" + "/properties/first_seq" + "/type"});
    }
    if (!("from" in instance)) e.push({instancePath: "", schemaPath: "" + "/properties/from"});
    else {
      if (typeof instance["from"] !== "number" || !Number.isInteger(instance["from"]) || instance["from"] < 0 || instance["from"] > 4294967295) e.push({instancePath: "" + "/from", schemaPath: "" + "/properties/from" + "/type"});
    }
    if (!("index" in instance)) e.push({instancePath: "", schemaPath: "" + "/properties/index"});
    else {
      if (typeof instance["index"] !== "number" || !Number.isInteger(instance["index"]) || instance["index"] < 0 || instance["index"] > 4294967295) e.push({instancePath: "" + "/index", schemaPath: "" + "/properties/index" + "/type"});
    }
    if (!("last_seq" in instance)) e.push({instancePath: "", schemaPath: "" + "/properties/last_seq"});
    else {
      if (typeof instance["last_seq"] !== "number" || !Number.isInteger(instance["last_seq"]) || instance["last_seq"] < 0 || instance["last_seq"] > 4294967295) e.push({instancePath: "" + "/last_seq", schemaPath: "" + "/properties/last_seq" + "/type"});
    }
    if (!("rows" in instance)) e.push({instancePath: "", schemaPath: "" + "/properties/rows"});
    else {
      if (!Array.isArray(instance["rows"])) {
        e.push({instancePath: "" + "/rows", schemaPath: "" + "/properties/rows" + "/elements"});
      } else {
        for (let i = 0; i < instance["rows"].length; i++) {
        }
      }
    }
    if (!("to" in instance)) e.push({instancePath: "", schemaPath: "" + "/properties/to"});
    else {
      if (typeof instance["to"] !== "number" || !Number.isInteger(instance["to"]) || instance["to"] < 0 || instance["to"] > 4294967295) e.push({instancePath: "" + "/to", schemaPath: "" + "/properties/to" + "/type"});
    }
    for (const k in instance) {
      if (k !== "contract" && k !== "first_seq" && k !== "from" && k !== "index" && k !== "last_seq" && k !== "rows" && k !== "to") e.push({instancePath: "" + "/" + k, schemaPath: ""});
    }
  }
  return e;
}
