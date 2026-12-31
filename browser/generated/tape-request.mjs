// @ts-nocheck
export function validate(instance) {
  const e = [];
  if (instance === null || typeof instance !== "object" || Array.isArray(instance)) {
    e.push({instancePath: "", schemaPath: "" + "/discriminator"});
  } else if (!("_type" in instance)) {
    e.push({instancePath: "", schemaPath: "" + "/discriminator"});
  } else if (typeof instance["_type"] !== "string") {
    e.push({instancePath: "" + "/_type", schemaPath: "" + "/discriminator"});
  } else if (instance["_type"] === "tape_next") {
    if (instance === null || typeof instance !== "object" || Array.isArray(instance)) {
      e.push({instancePath: "", schemaPath: "" + "/mapping/tape_next" + "/properties"});
    } else {
      if (!("index" in instance)) e.push({instancePath: "", schemaPath: "" + "/mapping/tape_next" + "/properties/index"});
      else {
        if (typeof instance["index"] !== "number" || !Number.isInteger(instance["index"]) || instance["index"] < 0 || instance["index"] > 4294967295) e.push({instancePath: "" + "/index", schemaPath: "" + "/mapping/tape_next" + "/properties/index" + "/type"});
      }
      if (!("run_id" in instance)) e.push({instancePath: "", schemaPath: "" + "/mapping/tape_next" + "/properties/run_id"});
      else {
        if (typeof instance["run_id"] !== "string") e.push({instancePath: "" + "/run_id", schemaPath: "" + "/mapping/tape_next" + "/properties/run_id" + "/type"});
      }
      for (const k in instance) {
        if (k !== "_type" && k !== "index" && k !== "run_id") e.push({instancePath: "" + "/" + k, schemaPath: "" + "/mapping/tape_next"});
      }
    }
  } else if (instance["_type"] === "tape_open") {
    if (instance === null || typeof instance !== "object" || Array.isArray(instance)) {
      e.push({instancePath: "", schemaPath: "" + "/mapping/tape_open" + "/properties"});
    } else {
      if (!("seed" in instance)) e.push({instancePath: "", schemaPath: "" + "/mapping/tape_open" + "/properties/seed"});
      else {
        if (typeof instance["seed"] !== "string") e.push({instancePath: "" + "/seed", schemaPath: "" + "/mapping/tape_open" + "/properties/seed" + "/type"});
      }
      if (!("topology" in instance)) e.push({instancePath: "", schemaPath: "" + "/mapping/tape_open" + "/properties/topology"});
      else {
        if (instance["topology"] === null || typeof instance["topology"] !== "object" || Array.isArray(instance["topology"])) {
          e.push({instancePath: "" + "/topology", schemaPath: "" + "/mapping/tape_open" + "/properties/topology" + "/properties"});
        } else {
          if (!("members" in instance["topology"])) e.push({instancePath: "" + "/topology", schemaPath: "" + "/mapping/tape_open" + "/properties/topology" + "/properties/members"});
          else {
            if (!Array.isArray(instance["topology"]["members"])) {
              e.push({instancePath: "" + "/topology" + "/members", schemaPath: "" + "/mapping/tape_open" + "/properties/topology" + "/properties/members" + "/elements"});
            } else {
              for (let i = 0; i < instance["topology"]["members"].length; i++) {
                if (instance["topology"]["members"][i] === null || typeof instance["topology"]["members"][i] !== "object" || Array.isArray(instance["topology"]["members"][i])) {
                  e.push({instancePath: "" + "/topology" + "/members" + "/" + i, schemaPath: "" + "/mapping/tape_open" + "/properties/topology" + "/properties/members" + "/elements" + "/properties"});
                } else {
                  if (!("node" in instance["topology"]["members"][i])) e.push({instancePath: "" + "/topology" + "/members" + "/" + i, schemaPath: "" + "/mapping/tape_open" + "/properties/topology" + "/properties/members" + "/elements" + "/properties/node"});
                  else {
                    if (typeof instance["topology"]["members"][i]["node"] !== "string") e.push({instancePath: "" + "/topology" + "/members" + "/" + i + "/node", schemaPath: "" + "/mapping/tape_open" + "/properties/topology" + "/properties/members" + "/elements" + "/properties/node" + "/type"});
                  }
                  if (!("system" in instance["topology"]["members"][i])) e.push({instancePath: "" + "/topology" + "/members" + "/" + i, schemaPath: "" + "/mapping/tape_open" + "/properties/topology" + "/properties/members" + "/elements" + "/properties/system"});
                  else {
                    if (typeof instance["topology"]["members"][i]["system"] !== "string") e.push({instancePath: "" + "/topology" + "/members" + "/" + i + "/system", schemaPath: "" + "/mapping/tape_open" + "/properties/topology" + "/properties/members" + "/elements" + "/properties/system" + "/type"});
                  }
                  if (!("weight" in instance["topology"]["members"][i])) e.push({instancePath: "" + "/topology" + "/members" + "/" + i, schemaPath: "" + "/mapping/tape_open" + "/properties/topology" + "/properties/members" + "/elements" + "/properties/weight"});
                  else {
                    if (typeof instance["topology"]["members"][i]["weight"] !== "number" || !Number.isInteger(instance["topology"]["members"][i]["weight"]) || instance["topology"]["members"][i]["weight"] < 0 || instance["topology"]["members"][i]["weight"] > 4294967295) e.push({instancePath: "" + "/topology" + "/members" + "/" + i + "/weight", schemaPath: "" + "/mapping/tape_open" + "/properties/topology" + "/properties/members" + "/elements" + "/properties/weight" + "/type"});
                  }
                  for (const k in instance["topology"]["members"][i]) {
                    if (k !== "node" && k !== "system" && k !== "weight") e.push({instancePath: "" + "/topology" + "/members" + "/" + i + "/" + k, schemaPath: "" + "/mapping/tape_open" + "/properties/topology" + "/properties/members" + "/elements"});
                  }
                }
              }
            }
          }
          for (const k in instance["topology"]) {
            if (k !== "members") e.push({instancePath: "" + "/topology" + "/" + k, schemaPath: "" + "/mapping/tape_open" + "/properties/topology"});
          }
        }
      }
      for (const k in instance) {
        if (k !== "_type" && k !== "seed" && k !== "topology") e.push({instancePath: "" + "/" + k, schemaPath: "" + "/mapping/tape_open"});
      }
    }
  } else {
    e.push({instancePath: "" + "/_type", schemaPath: "" + "/mapping"});
  }
  return e;
}
