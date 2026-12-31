// @ts-nocheck
export function validate(instance) {
  const e = [];
  if (instance === null || typeof instance !== "object" || Array.isArray(instance)) {
    e.push({instancePath: "", schemaPath: "" + "/discriminator"});
  } else if (!("kind" in instance)) {
    e.push({instancePath: "", schemaPath: "" + "/discriminator"});
  } else if (typeof instance["kind"] !== "string") {
    e.push({instancePath: "" + "/kind", schemaPath: "" + "/discriminator"});
  } else if (instance["kind"] === "apply") {
    if (instance === null || typeof instance !== "object" || Array.isArray(instance)) {
      e.push({instancePath: "", schemaPath: "" + "/mapping/apply" + "/properties"});
    } else {
      if (!("at" in instance)) e.push({instancePath: "", schemaPath: "" + "/mapping/apply" + "/properties/at"});
      else {
        if (typeof instance["at"] !== "number" || !Number.isInteger(instance["at"]) || instance["at"] < 0 || instance["at"] > 4294967295) e.push({instancePath: "" + "/at", schemaPath: "" + "/mapping/apply" + "/properties/at" + "/type"});
      }
      if (!("host" in instance)) e.push({instancePath: "", schemaPath: "" + "/mapping/apply" + "/properties/host"});
      else {
        if (typeof instance["host"] !== "string") e.push({instancePath: "" + "/host", schemaPath: "" + "/mapping/apply" + "/properties/host" + "/type"});
      }
      if (!("lsb" in instance)) e.push({instancePath: "", schemaPath: "" + "/mapping/apply" + "/properties/lsb"});
      else {
        if (typeof instance["lsb"] !== "string") e.push({instancePath: "" + "/lsb", schemaPath: "" + "/mapping/apply" + "/properties/lsb" + "/type"});
      }
      if (!("msb" in instance)) e.push({instancePath: "", schemaPath: "" + "/mapping/apply" + "/properties/msb"});
      else {
        if (typeof instance["msb"] !== "string") e.push({instancePath: "" + "/msb", schemaPath: "" + "/mapping/apply" + "/properties/msb" + "/type"});
      }
      if (!("slot" in instance)) e.push({instancePath: "", schemaPath: "" + "/mapping/apply" + "/properties/slot"});
      else {
        if (typeof instance["slot"] !== "number" || !Number.isInteger(instance["slot"]) || instance["slot"] < 0 || instance["slot"] > 4294967295) e.push({instancePath: "" + "/slot", schemaPath: "" + "/mapping/apply" + "/properties/slot" + "/type"});
      }
      for (const k in instance) {
        if (k !== "kind" && k !== "at" && k !== "host" && k !== "lsb" && k !== "msb" && k !== "slot") e.push({instancePath: "" + "/" + k, schemaPath: "" + "/mapping/apply"});
      }
    }
  } else if (instance["kind"] === "client") {
    if (instance === null || typeof instance !== "object" || Array.isArray(instance)) {
      e.push({instancePath: "", schemaPath: "" + "/mapping/client" + "/properties"});
    } else {
      if (!("at" in instance)) e.push({instancePath: "", schemaPath: "" + "/mapping/client" + "/properties/at"});
      else {
        if (typeof instance["at"] !== "number" || !Number.isInteger(instance["at"]) || instance["at"] < 0 || instance["at"] > 4294967295) e.push({instancePath: "" + "/at", schemaPath: "" + "/mapping/client" + "/properties/at" + "/type"});
      }
      if (!("host" in instance)) e.push({instancePath: "", schemaPath: "" + "/mapping/client" + "/properties/host"});
      else {
        if (typeof instance["host"] !== "string") e.push({instancePath: "" + "/host", schemaPath: "" + "/mapping/client" + "/properties/host" + "/type"});
      }
      if (!("verb" in instance)) e.push({instancePath: "", schemaPath: "" + "/mapping/client" + "/properties/verb"});
      else {
        if (typeof instance["verb"] !== "string") e.push({instancePath: "" + "/verb", schemaPath: "" + "/mapping/client" + "/properties/verb" + "/type"});
      }
      for (const k in instance) {
        if (k !== "kind" && k !== "at" && k !== "host" && k !== "verb") e.push({instancePath: "" + "/" + k, schemaPath: "" + "/mapping/client"});
      }
    }
  } else if (instance["kind"] === "deliver") {
    if (instance === null || typeof instance !== "object" || Array.isArray(instance)) {
      e.push({instancePath: "", schemaPath: "" + "/mapping/deliver" + "/properties"});
    } else {
      if (!("at" in instance)) e.push({instancePath: "", schemaPath: "" + "/mapping/deliver" + "/properties/at"});
      else {
        if (typeof instance["at"] !== "number" || !Number.isInteger(instance["at"]) || instance["at"] < 0 || instance["at"] > 4294967295) e.push({instancePath: "" + "/at", schemaPath: "" + "/mapping/deliver" + "/properties/at" + "/type"});
      }
      if (!("from" in instance)) e.push({instancePath: "", schemaPath: "" + "/mapping/deliver" + "/properties/from"});
      else {
        if (typeof instance["from"] !== "string") e.push({instancePath: "" + "/from", schemaPath: "" + "/mapping/deliver" + "/properties/from" + "/type"});
      }
      if (!("to" in instance)) e.push({instancePath: "", schemaPath: "" + "/mapping/deliver" + "/properties/to"});
      else {
        if (typeof instance["to"] !== "string") e.push({instancePath: "" + "/to", schemaPath: "" + "/mapping/deliver" + "/properties/to" + "/type"});
      }
      for (const k in instance) {
        if (k !== "kind" && k !== "at" && k !== "from" && k !== "to") e.push({instancePath: "" + "/" + k, schemaPath: "" + "/mapping/deliver"});
      }
    }
  } else if (instance["kind"] === "drop") {
    if (instance === null || typeof instance !== "object" || Array.isArray(instance)) {
      e.push({instancePath: "", schemaPath: "" + "/mapping/drop" + "/properties"});
    } else {
      if (!("at" in instance)) e.push({instancePath: "", schemaPath: "" + "/mapping/drop" + "/properties/at"});
      else {
        if (typeof instance["at"] !== "number" || !Number.isInteger(instance["at"]) || instance["at"] < 0 || instance["at"] > 4294967295) e.push({instancePath: "" + "/at", schemaPath: "" + "/mapping/drop" + "/properties/at" + "/type"});
      }
      if (!("from" in instance)) e.push({instancePath: "", schemaPath: "" + "/mapping/drop" + "/properties/from"});
      else {
        if (typeof instance["from"] !== "string") e.push({instancePath: "" + "/from", schemaPath: "" + "/mapping/drop" + "/properties/from" + "/type"});
      }
      if (!("to" in instance)) e.push({instancePath: "", schemaPath: "" + "/mapping/drop" + "/properties/to"});
      else {
        if (typeof instance["to"] !== "string") e.push({instancePath: "" + "/to", schemaPath: "" + "/mapping/drop" + "/properties/to" + "/type"});
      }
      for (const k in instance) {
        if (k !== "kind" && k !== "at" && k !== "from" && k !== "to") e.push({instancePath: "" + "/" + k, schemaPath: "" + "/mapping/drop"});
      }
    }
  } else if (instance["kind"] === "fault") {
    if (instance === null || typeof instance !== "object" || Array.isArray(instance)) {
      e.push({instancePath: "", schemaPath: "" + "/mapping/fault" + "/properties"});
    } else {
      if (!("action" in instance)) e.push({instancePath: "", schemaPath: "" + "/mapping/fault" + "/properties/action"});
      else {
        if (typeof instance["action"] !== "string") e.push({instancePath: "" + "/action", schemaPath: "" + "/mapping/fault" + "/properties/action" + "/type"});
      }
      if (!("at" in instance)) e.push({instancePath: "", schemaPath: "" + "/mapping/fault" + "/properties/at"});
      else {
        if (typeof instance["at"] !== "number" || !Number.isInteger(instance["at"]) || instance["at"] < 0 || instance["at"] > 4294967295) e.push({instancePath: "" + "/at", schemaPath: "" + "/mapping/fault" + "/properties/at" + "/type"});
      }
      if (!("host" in instance)) e.push({instancePath: "", schemaPath: "" + "/mapping/fault" + "/properties/host"});
      else {
        if (typeof instance["host"] !== "string") e.push({instancePath: "" + "/host", schemaPath: "" + "/mapping/fault" + "/properties/host" + "/type"});
      }
      for (const k in instance) {
        if (k !== "kind" && k !== "action" && k !== "at" && k !== "host") e.push({instancePath: "" + "/" + k, schemaPath: "" + "/mapping/fault"});
      }
    }
  } else if (instance["kind"] === "refuse") {
    if (instance === null || typeof instance !== "object" || Array.isArray(instance)) {
      e.push({instancePath: "", schemaPath: "" + "/mapping/refuse" + "/properties"});
    } else {
      if (!("at" in instance)) e.push({instancePath: "", schemaPath: "" + "/mapping/refuse" + "/properties/at"});
      else {
        if (typeof instance["at"] !== "number" || !Number.isInteger(instance["at"]) || instance["at"] < 0 || instance["at"] > 4294967295) e.push({instancePath: "" + "/at", schemaPath: "" + "/mapping/refuse" + "/properties/at" + "/type"});
      }
      if (!("host" in instance)) e.push({instancePath: "", schemaPath: "" + "/mapping/refuse" + "/properties/host"});
      else {
        if (typeof instance["host"] !== "string") e.push({instancePath: "" + "/host", schemaPath: "" + "/mapping/refuse" + "/properties/host" + "/type"});
      }
      if (!("input" in instance)) e.push({instancePath: "", schemaPath: "" + "/mapping/refuse" + "/properties/input"});
      else {
        if (typeof instance["input"] !== "number" || !Number.isInteger(instance["input"]) || instance["input"] < 0 || instance["input"] > 4294967295) e.push({instancePath: "" + "/input", schemaPath: "" + "/mapping/refuse" + "/properties/input" + "/type"});
      }
      if (!("reason" in instance)) e.push({instancePath: "", schemaPath: "" + "/mapping/refuse" + "/properties/reason"});
      else {
        if (typeof instance["reason"] !== "string") e.push({instancePath: "" + "/reason", schemaPath: "" + "/mapping/refuse" + "/properties/reason" + "/type"});
      }
      for (const k in instance) {
        if (k !== "kind" && k !== "at" && k !== "host" && k !== "input" && k !== "reason") e.push({instancePath: "" + "/" + k, schemaPath: "" + "/mapping/refuse"});
      }
    }
  } else if (instance["kind"] === "send") {
    if (instance === null || typeof instance !== "object" || Array.isArray(instance)) {
      e.push({instancePath: "", schemaPath: "" + "/mapping/send" + "/properties"});
    } else {
      if (!("at" in instance)) e.push({instancePath: "", schemaPath: "" + "/mapping/send" + "/properties/at"});
      else {
        if (typeof instance["at"] !== "number" || !Number.isInteger(instance["at"]) || instance["at"] < 0 || instance["at"] > 4294967295) e.push({instancePath: "" + "/at", schemaPath: "" + "/mapping/send" + "/properties/at" + "/type"});
      }
      if (!("bytes" in instance)) e.push({instancePath: "", schemaPath: "" + "/mapping/send" + "/properties/bytes"});
      else {
        if (typeof instance["bytes"] !== "number" || !Number.isInteger(instance["bytes"]) || instance["bytes"] < 0 || instance["bytes"] > 4294967295) e.push({instancePath: "" + "/bytes", schemaPath: "" + "/mapping/send" + "/properties/bytes" + "/type"});
      }
      if (!("host" in instance)) e.push({instancePath: "", schemaPath: "" + "/mapping/send" + "/properties/host"});
      else {
        if (typeof instance["host"] !== "string") e.push({instancePath: "" + "/host", schemaPath: "" + "/mapping/send" + "/properties/host" + "/type"});
      }
      if (!("to" in instance)) e.push({instancePath: "", schemaPath: "" + "/mapping/send" + "/properties/to"});
      else {
        if (typeof instance["to"] !== "string") e.push({instancePath: "" + "/to", schemaPath: "" + "/mapping/send" + "/properties/to" + "/type"});
      }
      for (const k in instance) {
        if (k !== "kind" && k !== "at" && k !== "bytes" && k !== "host" && k !== "to") e.push({instancePath: "" + "/" + k, schemaPath: "" + "/mapping/send"});
      }
    }
  } else if (instance["kind"] === "tick") {
    if (instance === null || typeof instance !== "object" || Array.isArray(instance)) {
      e.push({instancePath: "", schemaPath: "" + "/mapping/tick" + "/properties"});
    } else {
      if (!("at" in instance)) e.push({instancePath: "", schemaPath: "" + "/mapping/tick" + "/properties/at"});
      else {
        if (typeof instance["at"] !== "number" || !Number.isInteger(instance["at"]) || instance["at"] < 0 || instance["at"] > 4294967295) e.push({instancePath: "" + "/at", schemaPath: "" + "/mapping/tick" + "/properties/at" + "/type"});
      }
      if (!("host" in instance)) e.push({instancePath: "", schemaPath: "" + "/mapping/tick" + "/properties/host"});
      else {
        if (typeof instance["host"] !== "string") e.push({instancePath: "" + "/host", schemaPath: "" + "/mapping/tick" + "/properties/host" + "/type"});
      }
      for (const k in instance) {
        if (k !== "kind" && k !== "at" && k !== "host") e.push({instancePath: "" + "/" + k, schemaPath: "" + "/mapping/tick"});
      }
    }
  } else {
    e.push({instancePath: "" + "/kind", schemaPath: "" + "/mapping"});
  }
  return e;
}
