// @ts-nocheck
export function validate(instance) {
  const e = [];
  if (instance === null || typeof instance !== "object" || Array.isArray(instance)) {
    e.push({instancePath: "", schemaPath: "" + "/discriminator"});
  } else if (!("_type" in instance)) {
    e.push({instancePath: "", schemaPath: "" + "/discriminator"});
  } else if (typeof instance["_type"] !== "string") {
    e.push({instancePath: "" + "/_type", schemaPath: "" + "/discriminator"});
  } else if (instance["_type"] === "slab") {
    if (instance === null || typeof instance !== "object" || Array.isArray(instance)) {
      e.push({instancePath: "", schemaPath: "" + "/mapping/slab" + "/properties"});
    } else {
      if (!("config" in instance)) e.push({instancePath: "", schemaPath: "" + "/mapping/slab" + "/properties/config"});
      else {
        if (instance["config"] === null || typeof instance["config"] !== "object" || Array.isArray(instance["config"])) {
          e.push({instancePath: "" + "/config", schemaPath: "" + "/mapping/slab" + "/properties/config" + "/properties"});
        } else {
          if (!("client_interval_ms" in instance["config"])) e.push({instancePath: "" + "/config", schemaPath: "" + "/mapping/slab" + "/properties/config" + "/properties/client_interval_ms"});
          else {
            if (typeof instance["config"]["client_interval_ms"] !== "number" || !Number.isInteger(instance["config"]["client_interval_ms"]) || instance["config"]["client_interval_ms"] < 0 || instance["config"]["client_interval_ms"] > 4294967295) e.push({instancePath: "" + "/config" + "/client_interval_ms", schemaPath: "" + "/mapping/slab" + "/properties/config" + "/properties/client_interval_ms" + "/type"});
          }
          if (!("latency_base_ms" in instance["config"])) e.push({instancePath: "" + "/config", schemaPath: "" + "/mapping/slab" + "/properties/config" + "/properties/latency_base_ms"});
          else {
            if (typeof instance["config"]["latency_base_ms"] !== "number" || !Number.isInteger(instance["config"]["latency_base_ms"]) || instance["config"]["latency_base_ms"] < 0 || instance["config"]["latency_base_ms"] > 4294967295) e.push({instancePath: "" + "/config" + "/latency_base_ms", schemaPath: "" + "/mapping/slab" + "/properties/config" + "/properties/latency_base_ms" + "/type"});
          }
          if (!("latency_jitter_ms" in instance["config"])) e.push({instancePath: "" + "/config", schemaPath: "" + "/mapping/slab" + "/properties/config" + "/properties/latency_jitter_ms"});
          else {
            if (typeof instance["config"]["latency_jitter_ms"] !== "number" || !Number.isInteger(instance["config"]["latency_jitter_ms"]) || instance["config"]["latency_jitter_ms"] < 0 || instance["config"]["latency_jitter_ms"] > 4294967295) e.push({instancePath: "" + "/config" + "/latency_jitter_ms", schemaPath: "" + "/mapping/slab" + "/properties/config" + "/properties/latency_jitter_ms" + "/type"});
          }
          if (!("primary_timeout_ticks" in instance["config"])) e.push({instancePath: "" + "/config", schemaPath: "" + "/mapping/slab" + "/properties/config" + "/properties/primary_timeout_ticks"});
          else {
            if (typeof instance["config"]["primary_timeout_ticks"] !== "number" || !Number.isInteger(instance["config"]["primary_timeout_ticks"]) || instance["config"]["primary_timeout_ticks"] < 0 || instance["config"]["primary_timeout_ticks"] > 4294967295) e.push({instancePath: "" + "/config" + "/primary_timeout_ticks", schemaPath: "" + "/mapping/slab" + "/properties/config" + "/properties/primary_timeout_ticks" + "/type"});
          }
          if (!("replica_count" in instance["config"])) e.push({instancePath: "" + "/config", schemaPath: "" + "/mapping/slab" + "/properties/config" + "/properties/replica_count"});
          else {
            if (typeof instance["config"]["replica_count"] !== "number" || !Number.isInteger(instance["config"]["replica_count"]) || instance["config"]["replica_count"] < 0 || instance["config"]["replica_count"] > 4294967295) e.push({instancePath: "" + "/config" + "/replica_count", schemaPath: "" + "/mapping/slab" + "/properties/config" + "/properties/replica_count" + "/type"});
          }
          if (!("slab_ms" in instance["config"])) e.push({instancePath: "" + "/config", schemaPath: "" + "/mapping/slab" + "/properties/config" + "/properties/slab_ms"});
          else {
            if (typeof instance["config"]["slab_ms"] !== "number" || !Number.isInteger(instance["config"]["slab_ms"]) || instance["config"]["slab_ms"] < 0 || instance["config"]["slab_ms"] > 4294967295) e.push({instancePath: "" + "/config" + "/slab_ms", schemaPath: "" + "/mapping/slab" + "/properties/config" + "/properties/slab_ms" + "/type"});
          }
          if (!("tick_jitter_ms" in instance["config"])) e.push({instancePath: "" + "/config", schemaPath: "" + "/mapping/slab" + "/properties/config" + "/properties/tick_jitter_ms"});
          else {
            if (typeof instance["config"]["tick_jitter_ms"] !== "number" || !Number.isInteger(instance["config"]["tick_jitter_ms"]) || instance["config"]["tick_jitter_ms"] < 0 || instance["config"]["tick_jitter_ms"] > 4294967295) e.push({instancePath: "" + "/config" + "/tick_jitter_ms", schemaPath: "" + "/mapping/slab" + "/properties/config" + "/properties/tick_jitter_ms" + "/type"});
          }
          if (!("tick_mean_ms" in instance["config"])) e.push({instancePath: "" + "/config", schemaPath: "" + "/mapping/slab" + "/properties/config" + "/properties/tick_mean_ms"});
          else {
            if (typeof instance["config"]["tick_mean_ms"] !== "number" || !Number.isInteger(instance["config"]["tick_mean_ms"]) || instance["config"]["tick_mean_ms"] < 0 || instance["config"]["tick_mean_ms"] > 4294967295) e.push({instancePath: "" + "/config" + "/tick_mean_ms", schemaPath: "" + "/mapping/slab" + "/properties/config" + "/properties/tick_mean_ms" + "/type"});
          }
          for (const k in instance["config"]) {
            if (k !== "client_interval_ms" && k !== "latency_base_ms" && k !== "latency_jitter_ms" && k !== "primary_timeout_ticks" && k !== "replica_count" && k !== "slab_ms" && k !== "tick_jitter_ms" && k !== "tick_mean_ms") e.push({instancePath: "" + "/config" + "/" + k, schemaPath: "" + "/mapping/slab" + "/properties/config"});
          }
        }
      }
      if (!("events" in instance)) e.push({instancePath: "", schemaPath: "" + "/mapping/slab" + "/properties/events"});
      else {
        if (!Array.isArray(instance["events"])) {
          e.push({instancePath: "" + "/events", schemaPath: "" + "/mapping/slab" + "/properties/events" + "/elements"});
        } else {
          for (let i = 0; i < instance["events"].length; i++) {
          }
        }
      }
      if (!("first_seq" in instance)) e.push({instancePath: "", schemaPath: "" + "/mapping/slab" + "/properties/first_seq"});
      else {
        if (typeof instance["first_seq"] !== "number" || !Number.isInteger(instance["first_seq"]) || instance["first_seq"] < 0 || instance["first_seq"] > 4294967295) e.push({instancePath: "" + "/first_seq", schemaPath: "" + "/mapping/slab" + "/properties/first_seq" + "/type"});
      }
      if (!("from" in instance)) e.push({instancePath: "", schemaPath: "" + "/mapping/slab" + "/properties/from"});
      else {
        if (typeof instance["from"] !== "number" || !Number.isInteger(instance["from"]) || instance["from"] < 0 || instance["from"] > 4294967295) e.push({instancePath: "" + "/from", schemaPath: "" + "/mapping/slab" + "/properties/from" + "/type"});
      }
      if (!("index" in instance)) e.push({instancePath: "", schemaPath: "" + "/mapping/slab" + "/properties/index"});
      else {
        if (typeof instance["index"] !== "number" || !Number.isInteger(instance["index"]) || instance["index"] < 0 || instance["index"] > 4294967295) e.push({instancePath: "" + "/index", schemaPath: "" + "/mapping/slab" + "/properties/index" + "/type"});
      }
      if (!("last_seq" in instance)) e.push({instancePath: "", schemaPath: "" + "/mapping/slab" + "/properties/last_seq"});
      else {
        if (typeof instance["last_seq"] !== "number" || !Number.isInteger(instance["last_seq"]) || instance["last_seq"] < 0 || instance["last_seq"] > 4294967295) e.push({instancePath: "" + "/last_seq", schemaPath: "" + "/mapping/slab" + "/properties/last_seq" + "/type"});
      }
      if (!("run_id" in instance)) e.push({instancePath: "", schemaPath: "" + "/mapping/slab" + "/properties/run_id"});
      else {
        if (typeof instance["run_id"] !== "string") e.push({instancePath: "" + "/run_id", schemaPath: "" + "/mapping/slab" + "/properties/run_id" + "/type"});
      }
      if (!("seed" in instance)) e.push({instancePath: "", schemaPath: "" + "/mapping/slab" + "/properties/seed"});
      else {
        if (typeof instance["seed"] !== "string") e.push({instancePath: "" + "/seed", schemaPath: "" + "/mapping/slab" + "/properties/seed" + "/type"});
      }
      if (!("seed_hash" in instance)) e.push({instancePath: "", schemaPath: "" + "/mapping/slab" + "/properties/seed_hash"});
      else {
        if (typeof instance["seed_hash"] !== "string") e.push({instancePath: "" + "/seed_hash", schemaPath: "" + "/mapping/slab" + "/properties/seed_hash" + "/type"});
      }
      if (!("to" in instance)) e.push({instancePath: "", schemaPath: "" + "/mapping/slab" + "/properties/to"});
      else {
        if (typeof instance["to"] !== "number" || !Number.isInteger(instance["to"]) || instance["to"] < 0 || instance["to"] > 4294967295) e.push({instancePath: "" + "/to", schemaPath: "" + "/mapping/slab" + "/properties/to" + "/type"});
      }
      if (!("topology" in instance)) e.push({instancePath: "", schemaPath: "" + "/mapping/slab" + "/properties/topology"});
      else {
        if (instance["topology"] === null || typeof instance["topology"] !== "object" || Array.isArray(instance["topology"])) {
          e.push({instancePath: "" + "/topology", schemaPath: "" + "/mapping/slab" + "/properties/topology" + "/properties"});
        } else {
          if (!("members" in instance["topology"])) e.push({instancePath: "" + "/topology", schemaPath: "" + "/mapping/slab" + "/properties/topology" + "/properties/members"});
          else {
            if (!Array.isArray(instance["topology"]["members"])) {
              e.push({instancePath: "" + "/topology" + "/members", schemaPath: "" + "/mapping/slab" + "/properties/topology" + "/properties/members" + "/elements"});
            } else {
              for (let i = 0; i < instance["topology"]["members"].length; i++) {
                if (instance["topology"]["members"][i] === null || typeof instance["topology"]["members"][i] !== "object" || Array.isArray(instance["topology"]["members"][i])) {
                  e.push({instancePath: "" + "/topology" + "/members" + "/" + i, schemaPath: "" + "/mapping/slab" + "/properties/topology" + "/properties/members" + "/elements" + "/properties"});
                } else {
                  if (!("node" in instance["topology"]["members"][i])) e.push({instancePath: "" + "/topology" + "/members" + "/" + i, schemaPath: "" + "/mapping/slab" + "/properties/topology" + "/properties/members" + "/elements" + "/properties/node"});
                  else {
                    if (typeof instance["topology"]["members"][i]["node"] !== "string") e.push({instancePath: "" + "/topology" + "/members" + "/" + i + "/node", schemaPath: "" + "/mapping/slab" + "/properties/topology" + "/properties/members" + "/elements" + "/properties/node" + "/type"});
                  }
                  if (!("system" in instance["topology"]["members"][i])) e.push({instancePath: "" + "/topology" + "/members" + "/" + i, schemaPath: "" + "/mapping/slab" + "/properties/topology" + "/properties/members" + "/elements" + "/properties/system"});
                  else {
                    if (typeof instance["topology"]["members"][i]["system"] !== "string") e.push({instancePath: "" + "/topology" + "/members" + "/" + i + "/system", schemaPath: "" + "/mapping/slab" + "/properties/topology" + "/properties/members" + "/elements" + "/properties/system" + "/type"});
                  }
                  if (!("weight" in instance["topology"]["members"][i])) e.push({instancePath: "" + "/topology" + "/members" + "/" + i, schemaPath: "" + "/mapping/slab" + "/properties/topology" + "/properties/members" + "/elements" + "/properties/weight"});
                  else {
                    if (typeof instance["topology"]["members"][i]["weight"] !== "number" || !Number.isInteger(instance["topology"]["members"][i]["weight"]) || instance["topology"]["members"][i]["weight"] < 0 || instance["topology"]["members"][i]["weight"] > 4294967295) e.push({instancePath: "" + "/topology" + "/members" + "/" + i + "/weight", schemaPath: "" + "/mapping/slab" + "/properties/topology" + "/properties/members" + "/elements" + "/properties/weight" + "/type"});
                  }
                  for (const k in instance["topology"]["members"][i]) {
                    if (k !== "node" && k !== "system" && k !== "weight") e.push({instancePath: "" + "/topology" + "/members" + "/" + i + "/" + k, schemaPath: "" + "/mapping/slab" + "/properties/topology" + "/properties/members" + "/elements"});
                  }
                }
              }
            }
          }
          for (const k in instance["topology"]) {
            if (k !== "members") e.push({instancePath: "" + "/topology" + "/" + k, schemaPath: "" + "/mapping/slab" + "/properties/topology"});
          }
        }
      }
      for (const k in instance) {
        if (k !== "_type" && k !== "config" && k !== "events" && k !== "first_seq" && k !== "from" && k !== "index" && k !== "last_seq" && k !== "run_id" && k !== "seed" && k !== "seed_hash" && k !== "to" && k !== "topology") e.push({instancePath: "" + "/" + k, schemaPath: "" + "/mapping/slab"});
      }
    }
  } else if (instance["_type"] === "tape_refusal") {
    if (instance === null || typeof instance !== "object" || Array.isArray(instance)) {
      e.push({instancePath: "", schemaPath: "" + "/mapping/tape_refusal" + "/properties"});
    } else {
      if (!("reason" in instance)) e.push({instancePath: "", schemaPath: "" + "/mapping/tape_refusal" + "/properties/reason"});
      else {
        if (typeof instance["reason"] !== "string") e.push({instancePath: "" + "/reason", schemaPath: "" + "/mapping/tape_refusal" + "/properties/reason" + "/type"});
      }
      if (!("run_id" in instance)) e.push({instancePath: "", schemaPath: "" + "/mapping/tape_refusal" + "/properties/run_id"});
      else {
        if (typeof instance["run_id"] !== "string") e.push({instancePath: "" + "/run_id", schemaPath: "" + "/mapping/tape_refusal" + "/properties/run_id" + "/type"});
      }
      for (const k in instance) {
        if (k !== "_type" && k !== "reason" && k !== "run_id") e.push({instancePath: "" + "/" + k, schemaPath: "" + "/mapping/tape_refusal"});
      }
    }
  } else {
    e.push({instancePath: "" + "/_type", schemaPath: "" + "/mapping"});
  }
  return e;
}
