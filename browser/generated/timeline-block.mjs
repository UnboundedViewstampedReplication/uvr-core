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
    if (!("display_from" in instance)) e.push({instancePath: "", schemaPath: "" + "/properties/display_from"});
    else {
      if (typeof instance["display_from"] !== "number" || !Number.isInteger(instance["display_from"]) || instance["display_from"] < 0 || instance["display_from"] > 4294967295) e.push({instancePath: "" + "/display_from", schemaPath: "" + "/properties/display_from" + "/type"});
    }
    if (!("display_to" in instance)) e.push({instancePath: "", schemaPath: "" + "/properties/display_to"});
    else {
      if (typeof instance["display_to"] !== "number" || !Number.isInteger(instance["display_to"]) || instance["display_to"] < 0 || instance["display_to"] > 4294967295) e.push({instancePath: "" + "/display_to", schemaPath: "" + "/properties/display_to" + "/type"});
    }
    if (!("first_seq" in instance)) e.push({instancePath: "", schemaPath: "" + "/properties/first_seq"});
    else {
      if (typeof instance["first_seq"] !== "number" || !Number.isInteger(instance["first_seq"]) || instance["first_seq"] < 0 || instance["first_seq"] > 4294967295) e.push({instancePath: "" + "/first_seq", schemaPath: "" + "/properties/first_seq" + "/type"});
    }
    if (!("index" in instance)) e.push({instancePath: "", schemaPath: "" + "/properties/index"});
    else {
      if (typeof instance["index"] !== "number" || !Number.isInteger(instance["index"]) || instance["index"] < 0 || instance["index"] > 4294967295) e.push({instancePath: "" + "/index", schemaPath: "" + "/properties/index" + "/type"});
    }
    if (!("last_seq" in instance)) e.push({instancePath: "", schemaPath: "" + "/properties/last_seq"});
    else {
      if (typeof instance["last_seq"] !== "number" || !Number.isInteger(instance["last_seq"]) || instance["last_seq"] < 0 || instance["last_seq"] > 4294967295) e.push({instancePath: "" + "/last_seq", schemaPath: "" + "/properties/last_seq" + "/type"});
    }
    if (!("logical_from" in instance)) e.push({instancePath: "", schemaPath: "" + "/properties/logical_from"});
    else {
      if (typeof instance["logical_from"] !== "number" || !Number.isInteger(instance["logical_from"]) || instance["logical_from"] < 0 || instance["logical_from"] > 4294967295) e.push({instancePath: "" + "/logical_from", schemaPath: "" + "/properties/logical_from" + "/type"});
    }
    if (!("logical_to" in instance)) e.push({instancePath: "", schemaPath: "" + "/properties/logical_to"});
    else {
      if (typeof instance["logical_to"] !== "number" || !Number.isInteger(instance["logical_to"]) || instance["logical_to"] < 0 || instance["logical_to"] > 4294967295) e.push({instancePath: "" + "/logical_to", schemaPath: "" + "/properties/logical_to" + "/type"});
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
    for (const k in instance) {
      if (k !== "contract" && k !== "display_from" && k !== "display_to" && k !== "first_seq" && k !== "index" && k !== "last_seq" && k !== "logical_from" && k !== "logical_to" && k !== "rows") e.push({instancePath: "" + "/" + k, schemaPath: ""});
    }
  }
  return e;
}
