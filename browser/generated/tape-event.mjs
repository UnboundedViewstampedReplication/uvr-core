// @ts-nocheck
export function validate(instance) {
  const e = [];
  if (instance === null || typeof instance !== "object" || Array.isArray(instance)) {
    e.push({instancePath: "", schemaPath: "" + "/discriminator"});
  } else if (!("_type" in instance)) {
    e.push({instancePath: "", schemaPath: "" + "/discriminator"});
  } else if (typeof instance["_type"] !== "string") {
    e.push({instancePath: "" + "/_type", schemaPath: "" + "/discriminator"});
  } else if (instance["_type"] === "client") {
    if (instance === null || typeof instance !== "object" || Array.isArray(instance)) {
      e.push({instancePath: "", schemaPath: "" + "/mapping/client" + "/properties"});
    } else {
      if (!("at" in instance)) e.push({instancePath: "", schemaPath: "" + "/mapping/client" + "/properties/at"});
      else {
        if (typeof instance["at"] !== "number" || !Number.isInteger(instance["at"]) || instance["at"] < 0 || instance["at"] > 4294967295) e.push({instancePath: "" + "/at", schemaPath: "" + "/mapping/client" + "/properties/at" + "/type"});
      }
      if (!("lsb" in instance)) e.push({instancePath: "", schemaPath: "" + "/mapping/client" + "/properties/lsb"});
      else {
        if (typeof instance["lsb"] !== "string") e.push({instancePath: "" + "/lsb", schemaPath: "" + "/mapping/client" + "/properties/lsb" + "/type"});
      }
      if (!("msb" in instance)) e.push({instancePath: "", schemaPath: "" + "/mapping/client" + "/properties/msb"});
      else {
        if (typeof instance["msb"] !== "string") e.push({instancePath: "" + "/msb", schemaPath: "" + "/mapping/client" + "/properties/msb" + "/type"});
      }
      if (!("seq" in instance)) e.push({instancePath: "", schemaPath: "" + "/mapping/client" + "/properties/seq"});
      else {
        if (typeof instance["seq"] !== "number" || !Number.isInteger(instance["seq"]) || instance["seq"] < 0 || instance["seq"] > 4294967295) e.push({instancePath: "" + "/seq", schemaPath: "" + "/mapping/client" + "/properties/seq" + "/type"});
      }
      if (!("verb" in instance)) e.push({instancePath: "", schemaPath: "" + "/mapping/client" + "/properties/verb"});
      else {
        if (typeof instance["verb"] !== "string") e.push({instancePath: "" + "/verb", schemaPath: "" + "/mapping/client" + "/properties/verb" + "/type"});
      }
      for (const k in instance) {
        if (k !== "_type" && k !== "at" && k !== "lsb" && k !== "msb" && k !== "seq" && k !== "verb") e.push({instancePath: "" + "/" + k, schemaPath: "" + "/mapping/client"});
      }
    }
  } else if (instance["_type"] === "commit") {
    if (instance === null || typeof instance !== "object" || Array.isArray(instance)) {
      e.push({instancePath: "", schemaPath: "" + "/mapping/commit" + "/properties"});
    } else {
      if (!("at" in instance)) e.push({instancePath: "", schemaPath: "" + "/mapping/commit" + "/properties/at"});
      else {
        if (typeof instance["at"] !== "number" || !Number.isInteger(instance["at"]) || instance["at"] < 0 || instance["at"] > 4294967295) e.push({instancePath: "" + "/at", schemaPath: "" + "/mapping/commit" + "/properties/at" + "/type"});
      }
      if (!("committed" in instance)) e.push({instancePath: "", schemaPath: "" + "/mapping/commit" + "/properties/committed"});
      else {
        if (typeof instance["committed"] !== "string") e.push({instancePath: "" + "/committed", schemaPath: "" + "/mapping/commit" + "/properties/committed" + "/type"});
      }
      if (!("host" in instance)) e.push({instancePath: "", schemaPath: "" + "/mapping/commit" + "/properties/host"});
      else {
        if (typeof instance["host"] !== "string") e.push({instancePath: "" + "/host", schemaPath: "" + "/mapping/commit" + "/properties/host" + "/type"});
      }
      if (!("seq" in instance)) e.push({instancePath: "", schemaPath: "" + "/mapping/commit" + "/properties/seq"});
      else {
        if (typeof instance["seq"] !== "number" || !Number.isInteger(instance["seq"]) || instance["seq"] < 0 || instance["seq"] > 4294967295) e.push({instancePath: "" + "/seq", schemaPath: "" + "/mapping/commit" + "/properties/seq" + "/type"});
      }
      if (!("view" in instance)) e.push({instancePath: "", schemaPath: "" + "/mapping/commit" + "/properties/view"});
      else {
        if (typeof instance["view"] !== "number" || !Number.isInteger(instance["view"]) || instance["view"] < 0 || instance["view"] > 4294967295) e.push({instancePath: "" + "/view", schemaPath: "" + "/mapping/commit" + "/properties/view" + "/type"});
      }
      for (const k in instance) {
        if (k !== "_type" && k !== "at" && k !== "committed" && k !== "host" && k !== "seq" && k !== "view") e.push({instancePath: "" + "/" + k, schemaPath: "" + "/mapping/commit"});
      }
    }
  } else if (instance["_type"] === "fault") {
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
      if (!("seq" in instance)) e.push({instancePath: "", schemaPath: "" + "/mapping/fault" + "/properties/seq"});
      else {
        if (typeof instance["seq"] !== "number" || !Number.isInteger(instance["seq"]) || instance["seq"] < 0 || instance["seq"] > 4294967295) e.push({instancePath: "" + "/seq", schemaPath: "" + "/mapping/fault" + "/properties/seq" + "/type"});
      }
      for (const k in instance) {
        if (k !== "_type" && k !== "action" && k !== "at" && k !== "host" && k !== "seq") e.push({instancePath: "" + "/" + k, schemaPath: "" + "/mapping/fault"});
      }
    }
  } else if (instance["_type"] === "frontier") {
    if (instance === null || typeof instance !== "object" || Array.isArray(instance)) {
      e.push({instancePath: "", schemaPath: "" + "/mapping/frontier" + "/properties"});
    } else {
      if (!("accepted" in instance)) e.push({instancePath: "", schemaPath: "" + "/mapping/frontier" + "/properties/accepted"});
      else {
        if (typeof instance["accepted"] !== "string") e.push({instancePath: "" + "/accepted", schemaPath: "" + "/mapping/frontier" + "/properties/accepted" + "/type"});
      }
      if (!("applied" in instance)) e.push({instancePath: "", schemaPath: "" + "/mapping/frontier" + "/properties/applied"});
      else {
        if (typeof instance["applied"] !== "string") e.push({instancePath: "" + "/applied", schemaPath: "" + "/mapping/frontier" + "/properties/applied" + "/type"});
      }
      if (!("at" in instance)) e.push({instancePath: "", schemaPath: "" + "/mapping/frontier" + "/properties/at"});
      else {
        if (typeof instance["at"] !== "number" || !Number.isInteger(instance["at"]) || instance["at"] < 0 || instance["at"] > 4294967295) e.push({instancePath: "" + "/at", schemaPath: "" + "/mapping/frontier" + "/properties/at" + "/type"});
      }
      if (!("checkpoint" in instance)) e.push({instancePath: "", schemaPath: "" + "/mapping/frontier" + "/properties/checkpoint"});
      else {
        if (typeof instance["checkpoint"] !== "string") e.push({instancePath: "" + "/checkpoint", schemaPath: "" + "/mapping/frontier" + "/properties/checkpoint" + "/type"});
      }
      if (!("committed" in instance)) e.push({instancePath: "", schemaPath: "" + "/mapping/frontier" + "/properties/committed"});
      else {
        if (typeof instance["committed"] !== "string") e.push({instancePath: "" + "/committed", schemaPath: "" + "/mapping/frontier" + "/properties/committed" + "/type"});
      }
      if (!("era" in instance)) e.push({instancePath: "", schemaPath: "" + "/mapping/frontier" + "/properties/era"});
      else {
        if (typeof instance["era"] !== "number" || !Number.isInteger(instance["era"]) || instance["era"] < 0 || instance["era"] > 4294967295) e.push({instancePath: "" + "/era", schemaPath: "" + "/mapping/frontier" + "/properties/era" + "/type"});
      }
      if (!("faulted" in instance)) e.push({instancePath: "", schemaPath: "" + "/mapping/frontier" + "/properties/faulted"});
      else {
        if (typeof instance["faulted"] !== "boolean") e.push({instancePath: "" + "/faulted", schemaPath: "" + "/mapping/frontier" + "/properties/faulted" + "/type"});
      }
      if (!("host" in instance)) e.push({instancePath: "", schemaPath: "" + "/mapping/frontier" + "/properties/host"});
      else {
        if (typeof instance["host"] !== "string") e.push({instancePath: "" + "/host", schemaPath: "" + "/mapping/frontier" + "/properties/host" + "/type"});
      }
      if (!("is_primary" in instance)) e.push({instancePath: "", schemaPath: "" + "/mapping/frontier" + "/properties/is_primary"});
      else {
        if (typeof instance["is_primary"] !== "boolean") e.push({instancePath: "" + "/is_primary", schemaPath: "" + "/mapping/frontier" + "/properties/is_primary" + "/type"});
      }
      if (!("primary" in instance)) e.push({instancePath: "", schemaPath: "" + "/mapping/frontier" + "/properties/primary"});
      else {
        if (typeof instance["primary"] !== "string") e.push({instancePath: "" + "/primary", schemaPath: "" + "/mapping/frontier" + "/properties/primary" + "/type"});
      }
      if (!("retained_era" in instance)) e.push({instancePath: "", schemaPath: "" + "/mapping/frontier" + "/properties/retained_era"});
      else {
        if (typeof instance["retained_era"] !== "number" || !Number.isInteger(instance["retained_era"]) || instance["retained_era"] < 0 || instance["retained_era"] > 4294967295) e.push({instancePath: "" + "/retained_era", schemaPath: "" + "/mapping/frontier" + "/properties/retained_era" + "/type"});
      }
      if (!("retained_view" in instance)) e.push({instancePath: "", schemaPath: "" + "/mapping/frontier" + "/properties/retained_view"});
      else {
        if (typeof instance["retained_view"] !== "number" || !Number.isInteger(instance["retained_view"]) || instance["retained_view"] < 0 || instance["retained_view"] > 4294967295) e.push({instancePath: "" + "/retained_view", schemaPath: "" + "/mapping/frontier" + "/properties/retained_view" + "/type"});
      }
      if (!("revision" in instance)) e.push({instancePath: "", schemaPath: "" + "/mapping/frontier" + "/properties/revision"});
      else {
        if (typeof instance["revision"] !== "string") e.push({instancePath: "" + "/revision", schemaPath: "" + "/mapping/frontier" + "/properties/revision" + "/type"});
      }
      if (!("seq" in instance)) e.push({instancePath: "", schemaPath: "" + "/mapping/frontier" + "/properties/seq"});
      else {
        if (typeof instance["seq"] !== "number" || !Number.isInteger(instance["seq"]) || instance["seq"] < 0 || instance["seq"] > 4294967295) e.push({instancePath: "" + "/seq", schemaPath: "" + "/mapping/frontier" + "/properties/seq" + "/type"});
      }
      if (!("status" in instance)) e.push({instancePath: "", schemaPath: "" + "/mapping/frontier" + "/properties/status"});
      else {
        if (typeof instance["status"] !== "number" || !Number.isInteger(instance["status"]) || instance["status"] < 0 || instance["status"] > 4294967295) e.push({instancePath: "" + "/status", schemaPath: "" + "/mapping/frontier" + "/properties/status" + "/type"});
      }
      if (!("view" in instance)) e.push({instancePath: "", schemaPath: "" + "/mapping/frontier" + "/properties/view"});
      else {
        if (typeof instance["view"] !== "number" || !Number.isInteger(instance["view"]) || instance["view"] < 0 || instance["view"] > 4294967295) e.push({instancePath: "" + "/view", schemaPath: "" + "/mapping/frontier" + "/properties/view" + "/type"});
      }
      for (const k in instance) {
        if (k !== "_type" && k !== "accepted" && k !== "applied" && k !== "at" && k !== "checkpoint" && k !== "committed" && k !== "era" && k !== "faulted" && k !== "host" && k !== "is_primary" && k !== "primary" && k !== "retained_era" && k !== "retained_view" && k !== "revision" && k !== "seq" && k !== "status" && k !== "view") e.push({instancePath: "" + "/" + k, schemaPath: "" + "/mapping/frontier"});
      }
    }
  } else if (instance["_type"] === "journal_write") {
    if (instance === null || typeof instance !== "object" || Array.isArray(instance)) {
      e.push({instancePath: "", schemaPath: "" + "/mapping/journal_write" + "/properties"});
    } else {
      if (!("at" in instance)) e.push({instancePath: "", schemaPath: "" + "/mapping/journal_write" + "/properties/at"});
      else {
        if (typeof instance["at"] !== "number" || !Number.isInteger(instance["at"]) || instance["at"] < 0 || instance["at"] > 4294967295) e.push({instancePath: "" + "/at", schemaPath: "" + "/mapping/journal_write" + "/properties/at" + "/type"});
      }
      if (!("bytes" in instance)) e.push({instancePath: "", schemaPath: "" + "/mapping/journal_write" + "/properties/bytes"});
      else {
        if (typeof instance["bytes"] !== "number" || !Number.isInteger(instance["bytes"]) || instance["bytes"] < 0 || instance["bytes"] > 4294967295) e.push({instancePath: "" + "/bytes", schemaPath: "" + "/mapping/journal_write" + "/properties/bytes" + "/type"});
      }
      if (!("host" in instance)) e.push({instancePath: "", schemaPath: "" + "/mapping/journal_write" + "/properties/host"});
      else {
        if (typeof instance["host"] !== "string") e.push({instancePath: "" + "/host", schemaPath: "" + "/mapping/journal_write" + "/properties/host" + "/type"});
      }
      if (!("seq" in instance)) e.push({instancePath: "", schemaPath: "" + "/mapping/journal_write" + "/properties/seq"});
      else {
        if (typeof instance["seq"] !== "number" || !Number.isInteger(instance["seq"]) || instance["seq"] < 0 || instance["seq"] > 4294967295) e.push({instancePath: "" + "/seq", schemaPath: "" + "/mapping/journal_write" + "/properties/seq" + "/type"});
      }
      for (const k in instance) {
        if (k !== "_type" && k !== "at" && k !== "bytes" && k !== "host" && k !== "seq") e.push({instancePath: "" + "/" + k, schemaPath: "" + "/mapping/journal_write"});
      }
    }
  } else if (instance["_type"] === "log_write") {
    if (instance === null || typeof instance !== "object" || Array.isArray(instance)) {
      e.push({instancePath: "", schemaPath: "" + "/mapping/log_write" + "/properties"});
    } else {
      if (!("at" in instance)) e.push({instancePath: "", schemaPath: "" + "/mapping/log_write" + "/properties/at"});
      else {
        if (typeof instance["at"] !== "number" || !Number.isInteger(instance["at"]) || instance["at"] < 0 || instance["at"] > 4294967295) e.push({instancePath: "" + "/at", schemaPath: "" + "/mapping/log_write" + "/properties/at" + "/type"});
      }
      if (!("era" in instance)) e.push({instancePath: "", schemaPath: "" + "/mapping/log_write" + "/properties/era"});
      else {
        if (typeof instance["era"] !== "number" || !Number.isInteger(instance["era"]) || instance["era"] < 0 || instance["era"] > 4294967295) e.push({instancePath: "" + "/era", schemaPath: "" + "/mapping/log_write" + "/properties/era" + "/type"});
      }
      if (!("host" in instance)) e.push({instancePath: "", schemaPath: "" + "/mapping/log_write" + "/properties/host"});
      else {
        if (typeof instance["host"] !== "string") e.push({instancePath: "" + "/host", schemaPath: "" + "/mapping/log_write" + "/properties/host" + "/type"});
      }
      if (!("lsb" in instance)) e.push({instancePath: "", schemaPath: "" + "/mapping/log_write" + "/properties/lsb"});
      else {
        if (typeof instance["lsb"] !== "string") e.push({instancePath: "" + "/lsb", schemaPath: "" + "/mapping/log_write" + "/properties/lsb" + "/type"});
      }
      if (!("msb" in instance)) e.push({instancePath: "", schemaPath: "" + "/mapping/log_write" + "/properties/msb"});
      else {
        if (typeof instance["msb"] !== "string") e.push({instancePath: "" + "/msb", schemaPath: "" + "/mapping/log_write" + "/properties/msb" + "/type"});
      }
      if (!("seq" in instance)) e.push({instancePath: "", schemaPath: "" + "/mapping/log_write" + "/properties/seq"});
      else {
        if (typeof instance["seq"] !== "number" || !Number.isInteger(instance["seq"]) || instance["seq"] < 0 || instance["seq"] > 4294967295) e.push({instancePath: "" + "/seq", schemaPath: "" + "/mapping/log_write" + "/properties/seq" + "/type"});
      }
      if (!("slot" in instance)) e.push({instancePath: "", schemaPath: "" + "/mapping/log_write" + "/properties/slot"});
      else {
        if (typeof instance["slot"] !== "number" || !Number.isInteger(instance["slot"]) || instance["slot"] < 0 || instance["slot"] > 4294967295) e.push({instancePath: "" + "/slot", schemaPath: "" + "/mapping/log_write" + "/properties/slot" + "/type"});
      }
      if (!("view" in instance)) e.push({instancePath: "", schemaPath: "" + "/mapping/log_write" + "/properties/view"});
      else {
        if (typeof instance["view"] !== "number" || !Number.isInteger(instance["view"]) || instance["view"] < 0 || instance["view"] > 4294967295) e.push({instancePath: "" + "/view", schemaPath: "" + "/mapping/log_write" + "/properties/view" + "/type"});
      }
      for (const k in instance) {
        if (k !== "_type" && k !== "at" && k !== "era" && k !== "host" && k !== "lsb" && k !== "msb" && k !== "seq" && k !== "slot" && k !== "view") e.push({instancePath: "" + "/" + k, schemaPath: "" + "/mapping/log_write"});
      }
    }
  } else if (instance["_type"] === "membership") {
    if (instance === null || typeof instance !== "object" || Array.isArray(instance)) {
      e.push({instancePath: "", schemaPath: "" + "/mapping/membership" + "/properties"});
    } else {
      if (!("at" in instance)) e.push({instancePath: "", schemaPath: "" + "/mapping/membership" + "/properties/at"});
      else {
        if (typeof instance["at"] !== "number" || !Number.isInteger(instance["at"]) || instance["at"] < 0 || instance["at"] > 4294967295) e.push({instancePath: "" + "/at", schemaPath: "" + "/mapping/membership" + "/properties/at" + "/type"});
      }
      if (!("members" in instance)) e.push({instancePath: "", schemaPath: "" + "/mapping/membership" + "/properties/members"});
      else {
        if (!Array.isArray(instance["members"])) {
          e.push({instancePath: "" + "/members", schemaPath: "" + "/mapping/membership" + "/properties/members" + "/elements"});
        } else {
          for (let i = 0; i < instance["members"].length; i++) {
            if (instance["members"][i] === null || typeof instance["members"][i] !== "object" || Array.isArray(instance["members"][i])) {
              e.push({instancePath: "" + "/members" + "/" + i, schemaPath: "" + "/mapping/membership" + "/properties/members" + "/elements" + "/properties"});
            } else {
              if (!("node" in instance["members"][i])) e.push({instancePath: "" + "/members" + "/" + i, schemaPath: "" + "/mapping/membership" + "/properties/members" + "/elements" + "/properties/node"});
              else {
                if (typeof instance["members"][i]["node"] !== "string") e.push({instancePath: "" + "/members" + "/" + i + "/node", schemaPath: "" + "/mapping/membership" + "/properties/members" + "/elements" + "/properties/node" + "/type"});
              }
              if (!("system" in instance["members"][i])) e.push({instancePath: "" + "/members" + "/" + i, schemaPath: "" + "/mapping/membership" + "/properties/members" + "/elements" + "/properties/system"});
              else {
                if (typeof instance["members"][i]["system"] !== "string") e.push({instancePath: "" + "/members" + "/" + i + "/system", schemaPath: "" + "/mapping/membership" + "/properties/members" + "/elements" + "/properties/system" + "/type"});
              }
              if (!("weight" in instance["members"][i])) e.push({instancePath: "" + "/members" + "/" + i, schemaPath: "" + "/mapping/membership" + "/properties/members" + "/elements" + "/properties/weight"});
              else {
                if (typeof instance["members"][i]["weight"] !== "number" || !Number.isInteger(instance["members"][i]["weight"]) || instance["members"][i]["weight"] < 0 || instance["members"][i]["weight"] > 4294967295) e.push({instancePath: "" + "/members" + "/" + i + "/weight", schemaPath: "" + "/mapping/membership" + "/properties/members" + "/elements" + "/properties/weight" + "/type"});
              }
              for (const k in instance["members"][i]) {
                if (k !== "node" && k !== "system" && k !== "weight") e.push({instancePath: "" + "/members" + "/" + i + "/" + k, schemaPath: "" + "/mapping/membership" + "/properties/members" + "/elements"});
              }
            }
          }
        }
      }
      if (!("seq" in instance)) e.push({instancePath: "", schemaPath: "" + "/mapping/membership" + "/properties/seq"});
      else {
        if (typeof instance["seq"] !== "number" || !Number.isInteger(instance["seq"]) || instance["seq"] < 0 || instance["seq"] > 4294967295) e.push({instancePath: "" + "/seq", schemaPath: "" + "/mapping/membership" + "/properties/seq" + "/type"});
      }
      for (const k in instance) {
        if (k !== "_type" && k !== "at" && k !== "members" && k !== "seq") e.push({instancePath: "" + "/" + k, schemaPath: "" + "/mapping/membership"});
      }
    }
  } else if (instance["_type"] === "msg_drop") {
    if (instance === null || typeof instance !== "object" || Array.isArray(instance)) {
      e.push({instancePath: "", schemaPath: "" + "/mapping/msg_drop" + "/properties"});
    } else {
      if (!("at" in instance)) e.push({instancePath: "", schemaPath: "" + "/mapping/msg_drop" + "/properties/at"});
      else {
        if (typeof instance["at"] !== "number" || !Number.isInteger(instance["at"]) || instance["at"] < 0 || instance["at"] > 4294967295) e.push({instancePath: "" + "/at", schemaPath: "" + "/mapping/msg_drop" + "/properties/at" + "/type"});
      }
      if (!("bytes" in instance)) e.push({instancePath: "", schemaPath: "" + "/mapping/msg_drop" + "/properties/bytes"});
      else {
        if (typeof instance["bytes"] !== "number" || !Number.isInteger(instance["bytes"]) || instance["bytes"] < 0 || instance["bytes"] > 4294967295) e.push({instancePath: "" + "/bytes", schemaPath: "" + "/mapping/msg_drop" + "/properties/bytes" + "/type"});
      }
      if (!("from" in instance)) e.push({instancePath: "", schemaPath: "" + "/mapping/msg_drop" + "/properties/from"});
      else {
        if (typeof instance["from"] !== "string") e.push({instancePath: "" + "/from", schemaPath: "" + "/mapping/msg_drop" + "/properties/from" + "/type"});
      }
      if (!("id" in instance)) e.push({instancePath: "", schemaPath: "" + "/mapping/msg_drop" + "/properties/id"});
      else {
        if (typeof instance["id"] !== "number" || !Number.isInteger(instance["id"]) || instance["id"] < 0 || instance["id"] > 4294967295) e.push({instancePath: "" + "/id", schemaPath: "" + "/mapping/msg_drop" + "/properties/id" + "/type"});
      }
      if (!("seq" in instance)) e.push({instancePath: "", schemaPath: "" + "/mapping/msg_drop" + "/properties/seq"});
      else {
        if (typeof instance["seq"] !== "number" || !Number.isInteger(instance["seq"]) || instance["seq"] < 0 || instance["seq"] > 4294967295) e.push({instancePath: "" + "/seq", schemaPath: "" + "/mapping/msg_drop" + "/properties/seq" + "/type"});
      }
      if (!("to" in instance)) e.push({instancePath: "", schemaPath: "" + "/mapping/msg_drop" + "/properties/to"});
      else {
        if (typeof instance["to"] !== "string") e.push({instancePath: "" + "/to", schemaPath: "" + "/mapping/msg_drop" + "/properties/to" + "/type"});
      }
      for (const k in instance) {
        if (k !== "_type" && k !== "at" && k !== "bytes" && k !== "from" && k !== "id" && k !== "seq" && k !== "to") e.push({instancePath: "" + "/" + k, schemaPath: "" + "/mapping/msg_drop"});
      }
    }
  } else if (instance["_type"] === "msg_recv") {
    if (instance === null || typeof instance !== "object" || Array.isArray(instance)) {
      e.push({instancePath: "", schemaPath: "" + "/mapping/msg_recv" + "/properties"});
    } else {
      if (!("at" in instance)) e.push({instancePath: "", schemaPath: "" + "/mapping/msg_recv" + "/properties/at"});
      else {
        if (typeof instance["at"] !== "number" || !Number.isInteger(instance["at"]) || instance["at"] < 0 || instance["at"] > 4294967295) e.push({instancePath: "" + "/at", schemaPath: "" + "/mapping/msg_recv" + "/properties/at" + "/type"});
      }
      if (!("from" in instance)) e.push({instancePath: "", schemaPath: "" + "/mapping/msg_recv" + "/properties/from"});
      else {
        if (typeof instance["from"] !== "string") e.push({instancePath: "" + "/from", schemaPath: "" + "/mapping/msg_recv" + "/properties/from" + "/type"});
      }
      if (!("id" in instance)) e.push({instancePath: "", schemaPath: "" + "/mapping/msg_recv" + "/properties/id"});
      else {
        if (typeof instance["id"] !== "number" || !Number.isInteger(instance["id"]) || instance["id"] < 0 || instance["id"] > 4294967295) e.push({instancePath: "" + "/id", schemaPath: "" + "/mapping/msg_recv" + "/properties/id" + "/type"});
      }
      if (!("outcome" in instance)) e.push({instancePath: "", schemaPath: "" + "/mapping/msg_recv" + "/properties/outcome"});
      else {
        if (typeof instance["outcome"] !== "string" || !["ignored","answered"].includes(instance["outcome"])) e.push({instancePath: "" + "/outcome", schemaPath: "" + "/mapping/msg_recv" + "/properties/outcome" + "/enum"});
      }
      if (!("seq" in instance)) e.push({instancePath: "", schemaPath: "" + "/mapping/msg_recv" + "/properties/seq"});
      else {
        if (typeof instance["seq"] !== "number" || !Number.isInteger(instance["seq"]) || instance["seq"] < 0 || instance["seq"] > 4294967295) e.push({instancePath: "" + "/seq", schemaPath: "" + "/mapping/msg_recv" + "/properties/seq" + "/type"});
      }
      if (!("to" in instance)) e.push({instancePath: "", schemaPath: "" + "/mapping/msg_recv" + "/properties/to"});
      else {
        if (typeof instance["to"] !== "string") e.push({instancePath: "" + "/to", schemaPath: "" + "/mapping/msg_recv" + "/properties/to" + "/type"});
      }
      for (const k in instance) {
        if (k !== "_type" && k !== "at" && k !== "from" && k !== "id" && k !== "outcome" && k !== "seq" && k !== "to") e.push({instancePath: "" + "/" + k, schemaPath: "" + "/mapping/msg_recv"});
      }
    }
  } else if (instance["_type"] === "msg_send") {
    if (instance === null || typeof instance !== "object" || Array.isArray(instance)) {
      e.push({instancePath: "", schemaPath: "" + "/mapping/msg_send" + "/properties"});
    } else {
      if (!("arrive" in instance)) e.push({instancePath: "", schemaPath: "" + "/mapping/msg_send" + "/properties/arrive"});
      else {
        if (typeof instance["arrive"] !== "number" || !Number.isInteger(instance["arrive"]) || instance["arrive"] < 0 || instance["arrive"] > 4294967295) e.push({instancePath: "" + "/arrive", schemaPath: "" + "/mapping/msg_send" + "/properties/arrive" + "/type"});
      }
      if (!("at" in instance)) e.push({instancePath: "", schemaPath: "" + "/mapping/msg_send" + "/properties/at"});
      else {
        if (typeof instance["at"] !== "number" || !Number.isInteger(instance["at"]) || instance["at"] < 0 || instance["at"] > 4294967295) e.push({instancePath: "" + "/at", schemaPath: "" + "/mapping/msg_send" + "/properties/at" + "/type"});
      }
      if (!("bytes" in instance)) e.push({instancePath: "", schemaPath: "" + "/mapping/msg_send" + "/properties/bytes"});
      else {
        if (typeof instance["bytes"] !== "number" || !Number.isInteger(instance["bytes"]) || instance["bytes"] < 0 || instance["bytes"] > 4294967295) e.push({instancePath: "" + "/bytes", schemaPath: "" + "/mapping/msg_send" + "/properties/bytes" + "/type"});
      }
      if (!("from" in instance)) e.push({instancePath: "", schemaPath: "" + "/mapping/msg_send" + "/properties/from"});
      else {
        if (typeof instance["from"] !== "string") e.push({instancePath: "" + "/from", schemaPath: "" + "/mapping/msg_send" + "/properties/from" + "/type"});
      }
      if (!("id" in instance)) e.push({instancePath: "", schemaPath: "" + "/mapping/msg_send" + "/properties/id"});
      else {
        if (typeof instance["id"] !== "number" || !Number.isInteger(instance["id"]) || instance["id"] < 0 || instance["id"] > 4294967295) e.push({instancePath: "" + "/id", schemaPath: "" + "/mapping/msg_send" + "/properties/id" + "/type"});
      }
      if (!("sent" in instance)) e.push({instancePath: "", schemaPath: "" + "/mapping/msg_send" + "/properties/sent"});
      else {
        if (typeof instance["sent"] !== "number" || !Number.isInteger(instance["sent"]) || instance["sent"] < 0 || instance["sent"] > 4294967295) e.push({instancePath: "" + "/sent", schemaPath: "" + "/mapping/msg_send" + "/properties/sent" + "/type"});
      }
      if (!("seq" in instance)) e.push({instancePath: "", schemaPath: "" + "/mapping/msg_send" + "/properties/seq"});
      else {
        if (typeof instance["seq"] !== "number" || !Number.isInteger(instance["seq"]) || instance["seq"] < 0 || instance["seq"] > 4294967295) e.push({instancePath: "" + "/seq", schemaPath: "" + "/mapping/msg_send" + "/properties/seq" + "/type"});
      }
      if (!("to" in instance)) e.push({instancePath: "", schemaPath: "" + "/mapping/msg_send" + "/properties/to"});
      else {
        if (typeof instance["to"] !== "string") e.push({instancePath: "" + "/to", schemaPath: "" + "/mapping/msg_send" + "/properties/to" + "/type"});
      }
      for (const k in instance) {
        if (k !== "_type" && k !== "arrive" && k !== "at" && k !== "bytes" && k !== "from" && k !== "id" && k !== "sent" && k !== "seq" && k !== "to") e.push({instancePath: "" + "/" + k, schemaPath: "" + "/mapping/msg_send"});
      }
    }
  } else if (instance["_type"] === "refuse") {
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
      if (!("seq" in instance)) e.push({instancePath: "", schemaPath: "" + "/mapping/refuse" + "/properties/seq"});
      else {
        if (typeof instance["seq"] !== "number" || !Number.isInteger(instance["seq"]) || instance["seq"] < 0 || instance["seq"] > 4294967295) e.push({instancePath: "" + "/seq", schemaPath: "" + "/mapping/refuse" + "/properties/seq" + "/type"});
      }
      for (const k in instance) {
        if (k !== "_type" && k !== "at" && k !== "host" && k !== "input" && k !== "reason" && k !== "seq") e.push({instancePath: "" + "/" + k, schemaPath: "" + "/mapping/refuse"});
      }
    }
  } else if (instance["_type"] === "tick") {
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
      if (!("next_due" in instance)) e.push({instancePath: "", schemaPath: "" + "/mapping/tick" + "/properties/next_due"});
      else {
        if (typeof instance["next_due"] !== "number" || !Number.isInteger(instance["next_due"]) || instance["next_due"] < 0 || instance["next_due"] > 4294967295) e.push({instancePath: "" + "/next_due", schemaPath: "" + "/mapping/tick" + "/properties/next_due" + "/type"});
      }
      if (!("seq" in instance)) e.push({instancePath: "", schemaPath: "" + "/mapping/tick" + "/properties/seq"});
      else {
        if (typeof instance["seq"] !== "number" || !Number.isInteger(instance["seq"]) || instance["seq"] < 0 || instance["seq"] > 4294967295) e.push({instancePath: "" + "/seq", schemaPath: "" + "/mapping/tick" + "/properties/seq" + "/type"});
      }
      for (const k in instance) {
        if (k !== "_type" && k !== "at" && k !== "host" && k !== "next_due" && k !== "seq") e.push({instancePath: "" + "/" + k, schemaPath: "" + "/mapping/tick"});
      }
    }
  } else {
    e.push({instancePath: "" + "/_type", schemaPath: "" + "/mapping"});
  }
  return e;
}
