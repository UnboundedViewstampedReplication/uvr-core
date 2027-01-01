// @ts-nocheck
export function validate(instance) {
  const e = [];
  if (instance === null || typeof instance !== "object" || Array.isArray(instance)) {
    e.push({instancePath: "", schemaPath: "" + "/discriminator"});
  } else if (!("_type" in instance)) {
    e.push({instancePath: "", schemaPath: "" + "/discriminator"});
  } else if (typeof instance["_type"] !== "string") {
    e.push({instancePath: "" + "/_type", schemaPath: "" + "/discriminator"});
  } else if (instance["_type"] === "move") {
    if (instance === null || typeof instance !== "object" || Array.isArray(instance)) {
      e.push({instancePath: "", schemaPath: "" + "/mapping/move" + "/properties"});
    } else {
      if (!("at" in instance)) e.push({instancePath: "", schemaPath: "" + "/mapping/move" + "/properties/at"});
      else {
        if (typeof instance["at"] !== "number" || !Number.isInteger(instance["at"]) || instance["at"] < 0 || instance["at"] > 4294967295) e.push({instancePath: "" + "/at", schemaPath: "" + "/mapping/move" + "/properties/at" + "/type"});
      }
      if (!("keys" in instance)) e.push({instancePath: "", schemaPath: "" + "/mapping/move" + "/properties/keys"});
      else {
        if (!Array.isArray(instance["keys"])) {
          e.push({instancePath: "" + "/keys", schemaPath: "" + "/mapping/move" + "/properties/keys" + "/elements"});
        } else {
          for (let i = 0; i < instance["keys"].length; i++) {
            if (instance["keys"][i] === null || typeof instance["keys"][i] !== "object" || Array.isArray(instance["keys"][i])) {
              e.push({instancePath: "" + "/keys" + "/" + i, schemaPath: "" + "/mapping/move" + "/properties/keys" + "/elements" + "/properties"});
            } else {
              if (!("at" in instance["keys"][i])) e.push({instancePath: "" + "/keys" + "/" + i, schemaPath: "" + "/mapping/move" + "/properties/keys" + "/elements" + "/properties/at"});
              else {
                if (typeof instance["keys"][i]["at"] !== "number" || !Number.isInteger(instance["keys"][i]["at"]) || instance["keys"][i]["at"] < 0 || instance["keys"][i]["at"] > 4294967295) e.push({instancePath: "" + "/keys" + "/" + i + "/at", schemaPath: "" + "/mapping/move" + "/properties/keys" + "/elements" + "/properties/at" + "/type"});
              }
              if (!("v" in instance["keys"][i])) e.push({instancePath: "" + "/keys" + "/" + i, schemaPath: "" + "/mapping/move" + "/properties/keys" + "/elements" + "/properties/v"});
              else {
                if (typeof instance["keys"][i]["v"] !== "number" || !Number.isFinite(instance["keys"][i]["v"])) e.push({instancePath: "" + "/keys" + "/" + i + "/v", schemaPath: "" + "/mapping/move" + "/properties/keys" + "/elements" + "/properties/v" + "/type"});
              }
              for (const k in instance["keys"][i]) {
                if (k !== "at" && k !== "v") e.push({instancePath: "" + "/keys" + "/" + i + "/" + k, schemaPath: "" + "/mapping/move" + "/properties/keys" + "/elements"});
              }
            }
          }
        }
      }
      if (!("seq" in instance)) e.push({instancePath: "", schemaPath: "" + "/mapping/move" + "/properties/seq"});
      else {
        if (typeof instance["seq"] !== "number" || !Number.isInteger(instance["seq"]) || instance["seq"] < 0 || instance["seq"] > 4294967295) e.push({instancePath: "" + "/seq", schemaPath: "" + "/mapping/move" + "/properties/seq" + "/type"});
      }
      if (!("src_at" in instance)) e.push({instancePath: "", schemaPath: "" + "/mapping/move" + "/properties/src_at"});
      else {
        if (typeof instance["src_at"] !== "number" || !Number.isInteger(instance["src_at"]) || instance["src_at"] < 0 || instance["src_at"] > 4294967295) e.push({instancePath: "" + "/src_at", schemaPath: "" + "/mapping/move" + "/properties/src_at" + "/type"});
      }
      if (!("subject" in instance)) e.push({instancePath: "", schemaPath: "" + "/mapping/move" + "/properties/subject"});
      else {
        if (typeof instance["subject"] !== "string") e.push({instancePath: "" + "/subject", schemaPath: "" + "/mapping/move" + "/properties/subject" + "/type"});
      }
      for (const k in instance) {
        if (k !== "_type" && k !== "at" && k !== "keys" && k !== "seq" && k !== "src_at" && k !== "subject") e.push({instancePath: "" + "/" + k, schemaPath: "" + "/mapping/move"});
      }
    }
  } else if (instance["_type"] === "put") {
    if (instance === null || typeof instance !== "object" || Array.isArray(instance)) {
      e.push({instancePath: "", schemaPath: "" + "/mapping/put" + "/properties"});
    } else {
      if (!("at" in instance)) e.push({instancePath: "", schemaPath: "" + "/mapping/put" + "/properties/at"});
      else {
        if (typeof instance["at"] !== "number" || !Number.isInteger(instance["at"]) || instance["at"] < 0 || instance["at"] > 4294967295) e.push({instancePath: "" + "/at", schemaPath: "" + "/mapping/put" + "/properties/at" + "/type"});
      }
      if (!("draw" in instance)) e.push({instancePath: "", schemaPath: "" + "/mapping/put" + "/properties/draw"});
      else {
        if (instance["draw"] === null || typeof instance["draw"] !== "object" || Array.isArray(instance["draw"])) {
          e.push({instancePath: "" + "/draw", schemaPath: "" + "/mapping/put" + "/properties/draw" + "/discriminator"});
        } else if (!("kind" in instance["draw"])) {
          e.push({instancePath: "" + "/draw", schemaPath: "" + "/mapping/put" + "/properties/draw" + "/discriminator"});
        } else if (typeof instance["draw"]["kind"] !== "string") {
          e.push({instancePath: "" + "/draw" + "/kind", schemaPath: "" + "/mapping/put" + "/properties/draw" + "/discriminator"});
        } else if (instance["draw"]["kind"] === "ball") {
          if (instance["draw"] === null || typeof instance["draw"] !== "object" || Array.isArray(instance["draw"])) {
            e.push({instancePath: "" + "/draw", schemaPath: "" + "/mapping/put" + "/properties/draw" + "/mapping/ball" + "/properties"});
          } else {
            if (!("from" in instance["draw"])) e.push({instancePath: "" + "/draw", schemaPath: "" + "/mapping/put" + "/properties/draw" + "/mapping/ball" + "/properties/from"});
            else {
              if (typeof instance["draw"]["from"] !== "number" || !Number.isInteger(instance["draw"]["from"]) || instance["draw"]["from"] < 0 || instance["draw"]["from"] > 4294967295) e.push({instancePath: "" + "/draw" + "/from", schemaPath: "" + "/mapping/put" + "/properties/draw" + "/mapping/ball" + "/properties/from" + "/type"});
            }
            if (!("to" in instance["draw"])) e.push({instancePath: "" + "/draw", schemaPath: "" + "/mapping/put" + "/properties/draw" + "/mapping/ball" + "/properties/to"});
            else {
              if (typeof instance["draw"]["to"] !== "number" || !Number.isInteger(instance["draw"]["to"]) || instance["draw"]["to"] < 0 || instance["draw"]["to"] > 4294967295) e.push({instancePath: "" + "/draw" + "/to", schemaPath: "" + "/mapping/put" + "/properties/draw" + "/mapping/ball" + "/properties/to" + "/type"});
            }
            for (const k in instance["draw"]) {
              if (k !== "kind" && k !== "from" && k !== "to") e.push({instancePath: "" + "/draw" + "/" + k, schemaPath: "" + "/mapping/put" + "/properties/draw" + "/mapping/ball"});
            }
          }
        } else if (instance["draw"]["kind"] === "cell") {
          if (instance["draw"] === null || typeof instance["draw"] !== "object" || Array.isArray(instance["draw"])) {
            e.push({instancePath: "" + "/draw", schemaPath: "" + "/mapping/put" + "/properties/draw" + "/mapping/cell" + "/properties"});
          } else {
            if (!("applied" in instance["draw"])) e.push({instancePath: "" + "/draw", schemaPath: "" + "/mapping/put" + "/properties/draw" + "/mapping/cell" + "/properties/applied"});
            else {
              if (typeof instance["draw"]["applied"] !== "boolean") e.push({instancePath: "" + "/draw" + "/applied", schemaPath: "" + "/mapping/put" + "/properties/draw" + "/mapping/cell" + "/properties/applied" + "/type"});
            }
            if (!("committed" in instance["draw"])) e.push({instancePath: "" + "/draw", schemaPath: "" + "/mapping/put" + "/properties/draw" + "/mapping/cell" + "/properties/committed"});
            else {
              if (typeof instance["draw"]["committed"] !== "boolean") e.push({instancePath: "" + "/draw" + "/committed", schemaPath: "" + "/mapping/put" + "/properties/draw" + "/mapping/cell" + "/properties/committed" + "/type"});
            }
            if (!("node" in instance["draw"])) e.push({instancePath: "" + "/draw", schemaPath: "" + "/mapping/put" + "/properties/draw" + "/mapping/cell" + "/properties/node"});
            else {
              if (typeof instance["draw"]["node"] !== "number" || !Number.isInteger(instance["draw"]["node"]) || instance["draw"]["node"] < 0 || instance["draw"]["node"] > 4294967295) e.push({instancePath: "" + "/draw" + "/node", schemaPath: "" + "/mapping/put" + "/properties/draw" + "/mapping/cell" + "/properties/node" + "/type"});
            }
            if (!("slot" in instance["draw"])) e.push({instancePath: "" + "/draw", schemaPath: "" + "/mapping/put" + "/properties/draw" + "/mapping/cell" + "/properties/slot"});
            else {
              if (typeof instance["draw"]["slot"] !== "number" || !Number.isInteger(instance["draw"]["slot"]) || instance["draw"]["slot"] < 0 || instance["draw"]["slot"] > 4294967295) e.push({instancePath: "" + "/draw" + "/slot", schemaPath: "" + "/mapping/put" + "/properties/draw" + "/mapping/cell" + "/properties/slot" + "/type"});
            }
            if (!("tint" in instance["draw"])) e.push({instancePath: "" + "/draw", schemaPath: "" + "/mapping/put" + "/properties/draw" + "/mapping/cell" + "/properties/tint"});
            else {
              if (typeof instance["draw"]["tint"] !== "number" || !Number.isInteger(instance["draw"]["tint"]) || instance["draw"]["tint"] < 0 || instance["draw"]["tint"] > 4294967295) e.push({instancePath: "" + "/draw" + "/tint", schemaPath: "" + "/mapping/put" + "/properties/draw" + "/mapping/cell" + "/properties/tint" + "/type"});
            }
            if (!("view" in instance["draw"])) e.push({instancePath: "" + "/draw", schemaPath: "" + "/mapping/put" + "/properties/draw" + "/mapping/cell" + "/properties/view"});
            else {
              if (typeof instance["draw"]["view"] !== "number" || !Number.isInteger(instance["draw"]["view"]) || instance["draw"]["view"] < 0 || instance["draw"]["view"] > 4294967295) e.push({instancePath: "" + "/draw" + "/view", schemaPath: "" + "/mapping/put" + "/properties/draw" + "/mapping/cell" + "/properties/view" + "/type"});
            }
            for (const k in instance["draw"]) {
              if (k !== "kind" && k !== "applied" && k !== "committed" && k !== "node" && k !== "slot" && k !== "tint" && k !== "view") e.push({instancePath: "" + "/draw" + "/" + k, schemaPath: "" + "/mapping/put" + "/properties/draw" + "/mapping/cell"});
            }
          }
        } else if (instance["draw"]["kind"] === "drop") {
          if (instance["draw"] === null || typeof instance["draw"] !== "object" || Array.isArray(instance["draw"])) {
            e.push({instancePath: "" + "/draw", schemaPath: "" + "/mapping/put" + "/properties/draw" + "/mapping/drop" + "/properties"});
          } else {
            if (!("from" in instance["draw"])) e.push({instancePath: "" + "/draw", schemaPath: "" + "/mapping/put" + "/properties/draw" + "/mapping/drop" + "/properties/from"});
            else {
              if (typeof instance["draw"]["from"] !== "number" || !Number.isInteger(instance["draw"]["from"]) || instance["draw"]["from"] < 0 || instance["draw"]["from"] > 4294967295) e.push({instancePath: "" + "/draw" + "/from", schemaPath: "" + "/mapping/put" + "/properties/draw" + "/mapping/drop" + "/properties/from" + "/type"});
            }
            if (!("to" in instance["draw"])) e.push({instancePath: "" + "/draw", schemaPath: "" + "/mapping/put" + "/properties/draw" + "/mapping/drop" + "/properties/to"});
            else {
              if (typeof instance["draw"]["to"] !== "number" || !Number.isInteger(instance["draw"]["to"]) || instance["draw"]["to"] < 0 || instance["draw"]["to"] > 4294967295) e.push({instancePath: "" + "/draw" + "/to", schemaPath: "" + "/mapping/put" + "/properties/draw" + "/mapping/drop" + "/properties/to" + "/type"});
            }
            for (const k in instance["draw"]) {
              if (k !== "kind" && k !== "from" && k !== "to") e.push({instancePath: "" + "/draw" + "/" + k, schemaPath: "" + "/mapping/put" + "/properties/draw" + "/mapping/drop"});
            }
          }
        } else if (instance["draw"]["kind"] === "lead") {
          if (instance["draw"] === null || typeof instance["draw"] !== "object" || Array.isArray(instance["draw"])) {
            e.push({instancePath: "" + "/draw", schemaPath: "" + "/mapping/put" + "/properties/draw" + "/mapping/lead" + "/properties"});
          } else {
            if (!("node" in instance["draw"])) e.push({instancePath: "" + "/draw", schemaPath: "" + "/mapping/put" + "/properties/draw" + "/mapping/lead" + "/properties/node"});
            else {
              if (typeof instance["draw"]["node"] !== "number" || !Number.isInteger(instance["draw"]["node"]) || instance["draw"]["node"] < 0 || instance["draw"]["node"] > 4294967295) e.push({instancePath: "" + "/draw" + "/node", schemaPath: "" + "/mapping/put" + "/properties/draw" + "/mapping/lead" + "/properties/node" + "/type"});
            }
            if (!("window" in instance["draw"])) e.push({instancePath: "" + "/draw", schemaPath: "" + "/mapping/put" + "/properties/draw" + "/mapping/lead" + "/properties/window"});
            else {
              if (typeof instance["draw"]["window"] !== "number" || !Number.isInteger(instance["draw"]["window"]) || instance["draw"]["window"] < 0 || instance["draw"]["window"] > 4294967295) e.push({instancePath: "" + "/draw" + "/window", schemaPath: "" + "/mapping/put" + "/properties/draw" + "/mapping/lead" + "/properties/window" + "/type"});
            }
            for (const k in instance["draw"]) {
              if (k !== "kind" && k !== "node" && k !== "window") e.push({instancePath: "" + "/draw" + "/" + k, schemaPath: "" + "/mapping/put" + "/properties/draw" + "/mapping/lead"});
            }
          }
        } else if (instance["draw"]["kind"] === "server") {
          if (instance["draw"] === null || typeof instance["draw"] !== "object" || Array.isArray(instance["draw"])) {
            e.push({instancePath: "" + "/draw", schemaPath: "" + "/mapping/put" + "/properties/draw" + "/mapping/server" + "/properties"});
          } else {
            if (!("down" in instance["draw"])) e.push({instancePath: "" + "/draw", schemaPath: "" + "/mapping/put" + "/properties/draw" + "/mapping/server" + "/properties/down"});
            else {
              if (typeof instance["draw"]["down"] !== "boolean") e.push({instancePath: "" + "/draw" + "/down", schemaPath: "" + "/mapping/put" + "/properties/draw" + "/mapping/server" + "/properties/down" + "/type"});
            }
            if (!("label" in instance["draw"])) e.push({instancePath: "" + "/draw", schemaPath: "" + "/mapping/put" + "/properties/draw" + "/mapping/server" + "/properties/label"});
            else {
              if (typeof instance["draw"]["label"] !== "string") e.push({instancePath: "" + "/draw" + "/label", schemaPath: "" + "/mapping/put" + "/properties/draw" + "/mapping/server" + "/properties/label" + "/type"});
            }
            if (!("node" in instance["draw"])) e.push({instancePath: "" + "/draw", schemaPath: "" + "/mapping/put" + "/properties/draw" + "/mapping/server" + "/properties/node"});
            else {
              if (typeof instance["draw"]["node"] !== "number" || !Number.isInteger(instance["draw"]["node"]) || instance["draw"]["node"] < 0 || instance["draw"]["node"] > 4294967295) e.push({instancePath: "" + "/draw" + "/node", schemaPath: "" + "/mapping/put" + "/properties/draw" + "/mapping/server" + "/properties/node" + "/type"});
            }
            if (!("role" in instance["draw"])) e.push({instancePath: "" + "/draw", schemaPath: "" + "/mapping/put" + "/properties/draw" + "/mapping/server" + "/properties/role"});
            else {
              if (typeof instance["draw"]["role"] !== "string" || !["primary","follower"].includes(instance["draw"]["role"])) e.push({instancePath: "" + "/draw" + "/role", schemaPath: "" + "/mapping/put" + "/properties/draw" + "/mapping/server" + "/properties/role" + "/enum"});
            }
            if (!("tint" in instance["draw"])) e.push({instancePath: "" + "/draw", schemaPath: "" + "/mapping/put" + "/properties/draw" + "/mapping/server" + "/properties/tint"});
            else {
              if (typeof instance["draw"]["tint"] !== "number" || !Number.isInteger(instance["draw"]["tint"]) || instance["draw"]["tint"] < 0 || instance["draw"]["tint"] > 4294967295) e.push({instancePath: "" + "/draw" + "/tint", schemaPath: "" + "/mapping/put" + "/properties/draw" + "/mapping/server" + "/properties/tint" + "/type"});
            }
            if (!("view" in instance["draw"])) e.push({instancePath: "" + "/draw", schemaPath: "" + "/mapping/put" + "/properties/draw" + "/mapping/server" + "/properties/view"});
            else {
              if (typeof instance["draw"]["view"] !== "number" || !Number.isInteger(instance["draw"]["view"]) || instance["draw"]["view"] < 0 || instance["draw"]["view"] > 4294967295) e.push({instancePath: "" + "/draw" + "/view", schemaPath: "" + "/mapping/put" + "/properties/draw" + "/mapping/server" + "/properties/view" + "/type"});
            }
            for (const k in instance["draw"]) {
              if (k !== "kind" && k !== "down" && k !== "label" && k !== "node" && k !== "role" && k !== "tint" && k !== "view") e.push({instancePath: "" + "/draw" + "/" + k, schemaPath: "" + "/mapping/put" + "/properties/draw" + "/mapping/server"});
            }
          }
        } else if (instance["draw"]["kind"] === "words") {
          if (instance["draw"] === null || typeof instance["draw"] !== "object" || Array.isArray(instance["draw"])) {
            e.push({instancePath: "" + "/draw", schemaPath: "" + "/mapping/put" + "/properties/draw" + "/mapping/words" + "/properties"});
          } else {
            if (!("text" in instance["draw"])) e.push({instancePath: "" + "/draw", schemaPath: "" + "/mapping/put" + "/properties/draw" + "/mapping/words" + "/properties/text"});
            else {
              if (typeof instance["draw"]["text"] !== "string") e.push({instancePath: "" + "/draw" + "/text", schemaPath: "" + "/mapping/put" + "/properties/draw" + "/mapping/words" + "/properties/text" + "/type"});
            }
            for (const k in instance["draw"]) {
              if (k !== "kind" && k !== "text") e.push({instancePath: "" + "/draw" + "/" + k, schemaPath: "" + "/mapping/put" + "/properties/draw" + "/mapping/words"});
            }
          }
        } else {
          e.push({instancePath: "" + "/draw" + "/kind", schemaPath: "" + "/mapping/put" + "/properties/draw" + "/mapping"});
        }
      }
      if (!("seq" in instance)) e.push({instancePath: "", schemaPath: "" + "/mapping/put" + "/properties/seq"});
      else {
        if (typeof instance["seq"] !== "number" || !Number.isInteger(instance["seq"]) || instance["seq"] < 0 || instance["seq"] > 4294967295) e.push({instancePath: "" + "/seq", schemaPath: "" + "/mapping/put" + "/properties/seq" + "/type"});
      }
      if (!("src_at" in instance)) e.push({instancePath: "", schemaPath: "" + "/mapping/put" + "/properties/src_at"});
      else {
        if (typeof instance["src_at"] !== "number" || !Number.isInteger(instance["src_at"]) || instance["src_at"] < 0 || instance["src_at"] > 4294967295) e.push({instancePath: "" + "/src_at", schemaPath: "" + "/mapping/put" + "/properties/src_at" + "/type"});
      }
      if (!("subject" in instance)) e.push({instancePath: "", schemaPath: "" + "/mapping/put" + "/properties/subject"});
      else {
        if (typeof instance["subject"] !== "string") e.push({instancePath: "" + "/subject", schemaPath: "" + "/mapping/put" + "/properties/subject" + "/type"});
      }
      for (const k in instance) {
        if (k !== "_type" && k !== "at" && k !== "draw" && k !== "seq" && k !== "src_at" && k !== "subject") e.push({instancePath: "" + "/" + k, schemaPath: "" + "/mapping/put"});
      }
    }
  } else if (instance["_type"] === "take") {
    if (instance === null || typeof instance !== "object" || Array.isArray(instance)) {
      e.push({instancePath: "", schemaPath: "" + "/mapping/take" + "/properties"});
    } else {
      if (!("at" in instance)) e.push({instancePath: "", schemaPath: "" + "/mapping/take" + "/properties/at"});
      else {
        if (typeof instance["at"] !== "number" || !Number.isInteger(instance["at"]) || instance["at"] < 0 || instance["at"] > 4294967295) e.push({instancePath: "" + "/at", schemaPath: "" + "/mapping/take" + "/properties/at" + "/type"});
      }
      if (!("seq" in instance)) e.push({instancePath: "", schemaPath: "" + "/mapping/take" + "/properties/seq"});
      else {
        if (typeof instance["seq"] !== "number" || !Number.isInteger(instance["seq"]) || instance["seq"] < 0 || instance["seq"] > 4294967295) e.push({instancePath: "" + "/seq", schemaPath: "" + "/mapping/take" + "/properties/seq" + "/type"});
      }
      if (!("src_at" in instance)) e.push({instancePath: "", schemaPath: "" + "/mapping/take" + "/properties/src_at"});
      else {
        if (typeof instance["src_at"] !== "number" || !Number.isInteger(instance["src_at"]) || instance["src_at"] < 0 || instance["src_at"] > 4294967295) e.push({instancePath: "" + "/src_at", schemaPath: "" + "/mapping/take" + "/properties/src_at" + "/type"});
      }
      if (!("subject" in instance)) e.push({instancePath: "", schemaPath: "" + "/mapping/take" + "/properties/subject"});
      else {
        if (typeof instance["subject"] !== "string") e.push({instancePath: "" + "/subject", schemaPath: "" + "/mapping/take" + "/properties/subject" + "/type"});
      }
      for (const k in instance) {
        if (k !== "_type" && k !== "at" && k !== "seq" && k !== "src_at" && k !== "subject") e.push({instancePath: "" + "/" + k, schemaPath: "" + "/mapping/take"});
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
      if (!("seq" in instance)) e.push({instancePath: "", schemaPath: "" + "/mapping/tick" + "/properties/seq"});
      else {
        if (typeof instance["seq"] !== "number" || !Number.isInteger(instance["seq"]) || instance["seq"] < 0 || instance["seq"] > 4294967295) e.push({instancePath: "" + "/seq", schemaPath: "" + "/mapping/tick" + "/properties/seq" + "/type"});
      }
      for (const k in instance) {
        if (k !== "_type" && k !== "at" && k !== "seq") e.push({instancePath: "" + "/" + k, schemaPath: "" + "/mapping/tick"});
      }
    }
  } else {
    e.push({instancePath: "" + "/_type", schemaPath: "" + "/mapping"});
  }
  return e;
}
