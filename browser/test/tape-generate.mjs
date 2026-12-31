/**
 * The tape generator battery (`.tmp/report-plan-tape.md` section 2's B3
 * row; decision-log entries 20–26): THE DETERMINISM LAW — the same seed
 * and topology give byte-identical slabs 0–2 over two independent runs,
 * a different seed is smoke-tested to differ (never claimed as a
 * theorem), and the golden tape (a pinned seed, run id and window) pins
 * one serialisation that must stand in BOTH runners; the half-open window
 * law (an event at exactly `to` lands in the next slab); the genesis
 * `membership` leading slab 0 with every event and envelope validated and
 * frozen against the B0 schemas and keys in schema field order; the
 * slab-seam continuity (`first_seq` = `last_seq` + 1, `from` = `to`, no
 * second membership — one universe, never re-booted); the dispatch guard
 * naming a `fault` while the slab still cuts; and the import scan proving
 * the generator arms no timer and draws no ambient randomness. Plain
 * assertions: the same module runs under bun and in the browser.
 */
import { uvrWasmBytes } from "./artifact.mjs";
import { assert, assertEqual, test } from "./harness.mjs";
import { pageStorage } from "./wrapper-driver.mjs";
import { createTapeGenerator } from "../web/tape/generator.mjs";
import { DEFAULT_SEED } from "../web/tape/rng.mjs";
import { validateTapeEvent, validateTapeSlab } from "../web/validators.mjs";

/**
 * One stamped tape event as the generator hands it over: the B0 schema's
 * `_type`, `at` and `seq`, the fact fields after them.
 *
 * @typedef {{ _type: string, at: number, seq: number } & Record<string, unknown>} TapeEvent
 */

/**
 * The slab envelope's config block, exactly the B0 schema's fields.
 *
 * @typedef {object} SlabConfig
 * @property {number} slab_ms
 * @property {number} replica_count
 * @property {number} tick_mean_ms
 * @property {number} tick_jitter_ms
 * @property {number} primary_timeout_ticks
 * @property {number} latency_base_ms
 * @property {number} latency_jitter_ms
 * @property {number} client_interval_ms
 */

/**
 * One slab envelope: the B0 `slab` variant, literal keys in schema field
 * order (the byte-identity of the determinism law compares
 * `JSON.stringify`).
 *
 * @typedef {object} TapeSlab
 * @property {string} _type
 * @property {string} run_id
 * @property {number} index
 * @property {number} from
 * @property {number} to
 * @property {number} first_seq
 * @property {number} last_seq
 * @property {string} seed
 * @property {string} seed_hash
 * @property {{ members: Array<{ system: string, node: string, weight: number }> }} topology
 * @property {SlabConfig} config
 * @property {TapeEvent[]} events
 */

/** The golden tape's pinned inputs: the seed string, run id and window. */
const GOLDEN_SEED = "golden";
const GOLDEN_RUN_ID = "golden-run";
const GOLDEN_SLAB_MS = 600;

/**
 * The pinned serialisation of one golden slab (`JSON.stringify` of the
 * whole validated, frozen envelope), observed from the landed generator
 * and pinned with the code — both runners must reproduce it byte for
 * byte.
 */
const GOLDEN_TAPE = "{\"_type\":\"slab\",\"run_id\":\"golden-run\",\"index\":0,\"from\":0,\"to\":600,\"first_seq\":0,\"last_seq\":96,\"seed\":\"golden\",\"seed_hash\":\"2b72c88efe37d9c4\",\"topology\":{\"members\":[{\"system\":\"00000000000000000000000000000001\",\"node\":\"00000000000000000000000000000001\",\"weight\":1},{\"system\":\"00000000000000000000000000000002\",\"node\":\"00000000000000000000000000000002\",\"weight\":1},{\"system\":\"00000000000000000000000000000003\",\"node\":\"00000000000000000000000000000003\",\"weight\":1}]},\"config\":{\"slab_ms\":600,\"replica_count\":3,\"tick_mean_ms\":100,\"tick_jitter_ms\":25,\"primary_timeout_ticks\":25,\"latency_base_ms\":12,\"latency_jitter_ms\":6,\"client_interval_ms\":500},\"events\":[{\"_type\":\"membership\",\"at\":0,\"seq\":0,\"members\":[{\"system\":\"00000000000000000000000000000001\",\"node\":\"00000000000000000000000000000001\",\"weight\":1},{\"system\":\"00000000000000000000000000000002\",\"node\":\"00000000000000000000000000000002\",\"weight\":1},{\"system\":\"00000000000000000000000000000003\",\"node\":\"00000000000000000000000000000003\",\"weight\":1}]},{\"_type\":\"journal_write\",\"at\":1,\"seq\":1,\"host\":\"00000000000000000000000000000001\",\"bytes\":148},{\"_type\":\"frontier\",\"at\":1,\"seq\":2,\"host\":\"00000000000000000000000000000001\",\"era\":1,\"view\":0,\"retained_era\":1,\"retained_view\":0,\"status\":0,\"faulted\":false,\"is_primary\":true,\"primary\":\"00000000000000000000000000000001\",\"accepted\":\"2\",\"committed\":\"2\",\"applied\":\"2\",\"checkpoint\":\"0\",\"revision\":\"1\"},{\"_type\":\"msg_send\",\"at\":1,\"seq\":3,\"id\":1,\"from\":\"00000000000000000000000000000001\",\"to\":\"00000000000000000000000000000002\",\"sent\":1,\"arrive\":19,\"bytes\":29},{\"_type\":\"msg_send\",\"at\":1,\"seq\":4,\"id\":2,\"from\":\"00000000000000000000000000000001\",\"to\":\"00000000000000000000000000000003\",\"sent\":1,\"arrive\":15,\"bytes\":29},{\"_type\":\"tick\",\"at\":1,\"seq\":5,\"host\":\"00000000000000000000000000000001\",\"next_due\":115},{\"_type\":\"journal_write\",\"at\":1,\"seq\":6,\"host\":\"00000000000000000000000000000002\",\"bytes\":148},{\"_type\":\"frontier\",\"at\":1,\"seq\":7,\"host\":\"00000000000000000000000000000002\",\"era\":1,\"view\":0,\"retained_era\":1,\"retained_view\":0,\"status\":4,\"faulted\":false,\"is_primary\":false,\"primary\":\"00000000000000000000000000000001\",\"accepted\":\"2\",\"committed\":\"2\",\"applied\":\"2\",\"checkpoint\":\"0\",\"revision\":\"1\"},{\"_type\":\"tick\",\"at\":1,\"seq\":8,\"host\":\"00000000000000000000000000000002\",\"next_due\":121},{\"_type\":\"journal_write\",\"at\":1,\"seq\":9,\"host\":\"00000000000000000000000000000003\",\"bytes\":148},{\"_type\":\"frontier\",\"at\":1,\"seq\":10,\"host\":\"00000000000000000000000000000003\",\"era\":1,\"view\":0,\"retained_era\":1,\"retained_view\":0,\"status\":4,\"faulted\":false,\"is_primary\":false,\"primary\":\"00000000000000000000000000000001\",\"accepted\":\"2\",\"committed\":\"2\",\"applied\":\"2\",\"checkpoint\":\"0\",\"revision\":\"1\"},{\"_type\":\"tick\",\"at\":1,\"seq\":11,\"host\":\"00000000000000000000000000000003\",\"next_due\":114},{\"_type\":\"journal_write\",\"at\":15,\"seq\":12,\"host\":\"00000000000000000000000000000003\",\"bytes\":148},{\"_type\":\"msg_recv\",\"at\":15,\"seq\":13,\"id\":2,\"from\":\"00000000000000000000000000000001\",\"to\":\"00000000000000000000000000000003\",\"outcome\":\"ignored\"},{\"_type\":\"frontier\",\"at\":15,\"seq\":14,\"host\":\"00000000000000000000000000000003\",\"era\":1,\"view\":0,\"retained_era\":1,\"retained_view\":0,\"status\":0,\"faulted\":false,\"is_primary\":false,\"primary\":\"00000000000000000000000000000001\",\"accepted\":\"2\",\"committed\":\"2\",\"applied\":\"2\",\"checkpoint\":\"0\",\"revision\":\"2\"},{\"_type\":\"journal_write\",\"at\":19,\"seq\":15,\"host\":\"00000000000000000000000000000002\",\"bytes\":148},{\"_type\":\"msg_recv\",\"at\":19,\"seq\":16,\"id\":1,\"from\":\"00000000000000000000000000000001\",\"to\":\"00000000000000000000000000000002\",\"outcome\":\"ignored\"},{\"_type\":\"frontier\",\"at\":19,\"seq\":17,\"host\":\"00000000000000000000000000000002\",\"era\":1,\"view\":0,\"retained_era\":1,\"retained_view\":0,\"status\":0,\"faulted\":false,\"is_primary\":false,\"primary\":\"00000000000000000000000000000001\",\"accepted\":\"2\",\"committed\":\"2\",\"applied\":\"2\",\"checkpoint\":\"0\",\"revision\":\"2\"},{\"_type\":\"journal_write\",\"at\":114,\"seq\":18,\"host\":\"00000000000000000000000000000003\",\"bytes\":148},{\"_type\":\"frontier\",\"at\":114,\"seq\":19,\"host\":\"00000000000000000000000000000003\",\"era\":1,\"view\":0,\"retained_era\":1,\"retained_view\":0,\"status\":0,\"faulted\":false,\"is_primary\":false,\"primary\":\"00000000000000000000000000000001\",\"accepted\":\"2\",\"committed\":\"2\",\"applied\":\"2\",\"checkpoint\":\"0\",\"revision\":\"3\"},{\"_type\":\"tick\",\"at\":114,\"seq\":20,\"host\":\"00000000000000000000000000000003\",\"next_due\":192},{\"_type\":\"journal_write\",\"at\":115,\"seq\":21,\"host\":\"00000000000000000000000000000001\",\"bytes\":148},{\"_type\":\"frontier\",\"at\":115,\"seq\":22,\"host\":\"00000000000000000000000000000001\",\"era\":1,\"view\":0,\"retained_era\":1,\"retained_view\":0,\"status\":0,\"faulted\":false,\"is_primary\":true,\"primary\":\"00000000000000000000000000000001\",\"accepted\":\"2\",\"committed\":\"2\",\"applied\":\"2\",\"checkpoint\":\"0\",\"revision\":\"2\"},{\"_type\":\"tick\",\"at\":115,\"seq\":23,\"host\":\"00000000000000000000000000000001\",\"next_due\":203},{\"_type\":\"journal_write\",\"at\":121,\"seq\":24,\"host\":\"00000000000000000000000000000002\",\"bytes\":148},{\"_type\":\"frontier\",\"at\":121,\"seq\":25,\"host\":\"00000000000000000000000000000002\",\"era\":1,\"view\":0,\"retained_era\":1,\"retained_view\":0,\"status\":0,\"faulted\":false,\"is_primary\":false,\"primary\":\"00000000000000000000000000000001\",\"accepted\":\"2\",\"committed\":\"2\",\"applied\":\"2\",\"checkpoint\":\"0\",\"revision\":\"3\"},{\"_type\":\"tick\",\"at\":121,\"seq\":26,\"host\":\"00000000000000000000000000000002\",\"next_due\":201},{\"_type\":\"journal_write\",\"at\":192,\"seq\":27,\"host\":\"00000000000000000000000000000003\",\"bytes\":148},{\"_type\":\"frontier\",\"at\":192,\"seq\":28,\"host\":\"00000000000000000000000000000003\",\"era\":1,\"view\":0,\"retained_era\":1,\"retained_view\":0,\"status\":0,\"faulted\":false,\"is_primary\":false,\"primary\":\"00000000000000000000000000000001\",\"accepted\":\"2\",\"committed\":\"2\",\"applied\":\"2\",\"checkpoint\":\"0\",\"revision\":\"4\"},{\"_type\":\"tick\",\"at\":192,\"seq\":29,\"host\":\"00000000000000000000000000000003\",\"next_due\":292},{\"_type\":\"journal_write\",\"at\":201,\"seq\":30,\"host\":\"00000000000000000000000000000002\",\"bytes\":148},{\"_type\":\"frontier\",\"at\":201,\"seq\":31,\"host\":\"00000000000000000000000000000002\",\"era\":1,\"view\":0,\"retained_era\":1,\"retained_view\":0,\"status\":0,\"faulted\":false,\"is_primary\":false,\"primary\":\"00000000000000000000000000000001\",\"accepted\":\"2\",\"committed\":\"2\",\"applied\":\"2\",\"checkpoint\":\"0\",\"revision\":\"4\"},{\"_type\":\"tick\",\"at\":201,\"seq\":32,\"host\":\"00000000000000000000000000000002\",\"next_due\":307},{\"_type\":\"journal_write\",\"at\":203,\"seq\":33,\"host\":\"00000000000000000000000000000001\",\"bytes\":148},{\"_type\":\"frontier\",\"at\":203,\"seq\":34,\"host\":\"00000000000000000000000000000001\",\"era\":1,\"view\":0,\"retained_era\":1,\"retained_view\":0,\"status\":0,\"faulted\":false,\"is_primary\":true,\"primary\":\"00000000000000000000000000000001\",\"accepted\":\"2\",\"committed\":\"2\",\"applied\":\"2\",\"checkpoint\":\"0\",\"revision\":\"3\"},{\"_type\":\"tick\",\"at\":203,\"seq\":35,\"host\":\"00000000000000000000000000000001\",\"next_due\":322},{\"_type\":\"journal_write\",\"at\":292,\"seq\":36,\"host\":\"00000000000000000000000000000003\",\"bytes\":148},{\"_type\":\"frontier\",\"at\":292,\"seq\":37,\"host\":\"00000000000000000000000000000003\",\"era\":1,\"view\":0,\"retained_era\":1,\"retained_view\":0,\"status\":0,\"faulted\":false,\"is_primary\":false,\"primary\":\"00000000000000000000000000000001\",\"accepted\":\"2\",\"committed\":\"2\",\"applied\":\"2\",\"checkpoint\":\"0\",\"revision\":\"5\"},{\"_type\":\"tick\",\"at\":292,\"seq\":38,\"host\":\"00000000000000000000000000000003\",\"next_due\":382},{\"_type\":\"journal_write\",\"at\":307,\"seq\":39,\"host\":\"00000000000000000000000000000002\",\"bytes\":148},{\"_type\":\"frontier\",\"at\":307,\"seq\":40,\"host\":\"00000000000000000000000000000002\",\"era\":1,\"view\":0,\"retained_era\":1,\"retained_view\":0,\"status\":0,\"faulted\":false,\"is_primary\":false,\"primary\":\"00000000000000000000000000000001\",\"accepted\":\"2\",\"committed\":\"2\",\"applied\":\"2\",\"checkpoint\":\"0\",\"revision\":\"5\"},{\"_type\":\"tick\",\"at\":307,\"seq\":41,\"host\":\"00000000000000000000000000000002\",\"next_due\":414},{\"_type\":\"journal_write\",\"at\":322,\"seq\":42,\"host\":\"00000000000000000000000000000001\",\"bytes\":148},{\"_type\":\"frontier\",\"at\":322,\"seq\":43,\"host\":\"00000000000000000000000000000001\",\"era\":1,\"view\":0,\"retained_era\":1,\"retained_view\":0,\"status\":0,\"faulted\":false,\"is_primary\":true,\"primary\":\"00000000000000000000000000000001\",\"accepted\":\"2\",\"committed\":\"2\",\"applied\":\"2\",\"checkpoint\":\"0\",\"revision\":\"4\"},{\"_type\":\"tick\",\"at\":322,\"seq\":44,\"host\":\"00000000000000000000000000000001\",\"next_due\":441},{\"_type\":\"journal_write\",\"at\":382,\"seq\":45,\"host\":\"00000000000000000000000000000003\",\"bytes\":148},{\"_type\":\"frontier\",\"at\":382,\"seq\":46,\"host\":\"00000000000000000000000000000003\",\"era\":1,\"view\":0,\"retained_era\":1,\"retained_view\":0,\"status\":0,\"faulted\":false,\"is_primary\":false,\"primary\":\"00000000000000000000000000000001\",\"accepted\":\"2\",\"committed\":\"2\",\"applied\":\"2\",\"checkpoint\":\"0\",\"revision\":\"6\"},{\"_type\":\"tick\",\"at\":382,\"seq\":47,\"host\":\"00000000000000000000000000000003\",\"next_due\":457},{\"_type\":\"journal_write\",\"at\":414,\"seq\":48,\"host\":\"00000000000000000000000000000002\",\"bytes\":148},{\"_type\":\"frontier\",\"at\":414,\"seq\":49,\"host\":\"00000000000000000000000000000002\",\"era\":1,\"view\":0,\"retained_era\":1,\"retained_view\":0,\"status\":0,\"faulted\":false,\"is_primary\":false,\"primary\":\"00000000000000000000000000000001\",\"accepted\":\"2\",\"committed\":\"2\",\"applied\":\"2\",\"checkpoint\":\"0\",\"revision\":\"6\"},{\"_type\":\"tick\",\"at\":414,\"seq\":50,\"host\":\"00000000000000000000000000000002\",\"next_due\":539},{\"_type\":\"journal_write\",\"at\":441,\"seq\":51,\"host\":\"00000000000000000000000000000001\",\"bytes\":148},{\"_type\":\"frontier\",\"at\":441,\"seq\":52,\"host\":\"00000000000000000000000000000001\",\"era\":1,\"view\":0,\"retained_era\":1,\"retained_view\":0,\"status\":0,\"faulted\":false,\"is_primary\":true,\"primary\":\"00000000000000000000000000000001\",\"accepted\":\"2\",\"committed\":\"2\",\"applied\":\"2\",\"checkpoint\":\"0\",\"revision\":\"5\"},{\"_type\":\"tick\",\"at\":441,\"seq\":53,\"host\":\"00000000000000000000000000000001\",\"next_due\":560},{\"_type\":\"journal_write\",\"at\":457,\"seq\":54,\"host\":\"00000000000000000000000000000003\",\"bytes\":148},{\"_type\":\"frontier\",\"at\":457,\"seq\":55,\"host\":\"00000000000000000000000000000003\",\"era\":1,\"view\":0,\"retained_era\":1,\"retained_view\":0,\"status\":0,\"faulted\":false,\"is_primary\":false,\"primary\":\"00000000000000000000000000000001\",\"accepted\":\"2\",\"committed\":\"2\",\"applied\":\"2\",\"checkpoint\":\"0\",\"revision\":\"7\"},{\"_type\":\"tick\",\"at\":457,\"seq\":56,\"host\":\"00000000000000000000000000000003\",\"next_due\":543},{\"_type\":\"client\",\"at\":500,\"seq\":57,\"msb\":\"1\",\"lsb\":\"1\",\"verb\":\"write\"},{\"_type\":\"journal_write\",\"at\":500,\"seq\":58,\"host\":\"00000000000000000000000000000001\",\"bytes\":220},{\"_type\":\"frontier\",\"at\":500,\"seq\":59,\"host\":\"00000000000000000000000000000001\",\"era\":1,\"view\":0,\"retained_era\":1,\"retained_view\":0,\"status\":0,\"faulted\":false,\"is_primary\":true,\"primary\":\"00000000000000000000000000000001\",\"accepted\":\"3\",\"committed\":\"2\",\"applied\":\"2\",\"checkpoint\":\"0\",\"revision\":\"6\"},{\"_type\":\"msg_send\",\"at\":500,\"seq\":60,\"id\":3,\"from\":\"00000000000000000000000000000001\",\"to\":\"00000000000000000000000000000002\",\"sent\":500,\"arrive\":515,\"bytes\":97},{\"_type\":\"msg_send\",\"at\":500,\"seq\":61,\"id\":4,\"from\":\"00000000000000000000000000000001\",\"to\":\"00000000000000000000000000000003\",\"sent\":500,\"arrive\":511,\"bytes\":97},{\"_type\":\"refuse\",\"at\":500,\"seq\":62,\"host\":\"00000000000000000000000000000002\",\"input\":1,\"reason\":\"NotPrimary { view: Ballot(4294967296), primary: Some(NodeId(1)) }\"},{\"_type\":\"refuse\",\"at\":500,\"seq\":63,\"host\":\"00000000000000000000000000000003\",\"input\":1,\"reason\":\"NotPrimary { view: Ballot(4294967296), primary: Some(NodeId(1)) }\"},{\"_type\":\"journal_write\",\"at\":511,\"seq\":64,\"host\":\"00000000000000000000000000000003\",\"bytes\":220},{\"_type\":\"msg_recv\",\"at\":511,\"seq\":65,\"id\":4,\"from\":\"00000000000000000000000000000001\",\"to\":\"00000000000000000000000000000003\",\"outcome\":\"answered\"},{\"_type\":\"frontier\",\"at\":511,\"seq\":66,\"host\":\"00000000000000000000000000000003\",\"era\":1,\"view\":0,\"retained_era\":1,\"retained_view\":0,\"status\":0,\"faulted\":false,\"is_primary\":false,\"primary\":\"00000000000000000000000000000001\",\"accepted\":\"3\",\"committed\":\"2\",\"applied\":\"2\",\"checkpoint\":\"0\",\"revision\":\"8\"},{\"_type\":\"msg_send\",\"at\":511,\"seq\":67,\"id\":5,\"from\":\"00000000000000000000000000000003\",\"to\":\"00000000000000000000000000000001\",\"sent\":511,\"arrive\":525,\"bytes\":21},{\"_type\":\"journal_write\",\"at\":515,\"seq\":68,\"host\":\"00000000000000000000000000000002\",\"bytes\":220},{\"_type\":\"msg_recv\",\"at\":515,\"seq\":69,\"id\":3,\"from\":\"00000000000000000000000000000001\",\"to\":\"00000000000000000000000000000002\",\"outcome\":\"answered\"},{\"_type\":\"frontier\",\"at\":515,\"seq\":70,\"host\":\"00000000000000000000000000000002\",\"era\":1,\"view\":0,\"retained_era\":1,\"retained_view\":0,\"status\":0,\"faulted\":false,\"is_primary\":false,\"primary\":\"00000000000000000000000000000001\",\"accepted\":\"3\",\"committed\":\"2\",\"applied\":\"2\",\"checkpoint\":\"0\",\"revision\":\"7\"},{\"_type\":\"msg_send\",\"at\":515,\"seq\":71,\"id\":6,\"from\":\"00000000000000000000000000000002\",\"to\":\"00000000000000000000000000000001\",\"sent\":515,\"arrive\":523,\"bytes\":21},{\"_type\":\"journal_write\",\"at\":523,\"seq\":72,\"host\":\"00000000000000000000000000000001\",\"bytes\":220},{\"_type\":\"log_write\",\"at\":523,\"seq\":73,\"host\":\"00000000000000000000000000000001\",\"slot\":3,\"era\":1,\"view\":0,\"msb\":\"1\",\"lsb\":\"1\"},{\"_type\":\"journal_write\",\"at\":523,\"seq\":74,\"host\":\"00000000000000000000000000000001\",\"bytes\":220},{\"_type\":\"msg_recv\",\"at\":523,\"seq\":75,\"id\":6,\"from\":\"00000000000000000000000000000002\",\"to\":\"00000000000000000000000000000001\",\"outcome\":\"answered\"},{\"_type\":\"commit\",\"at\":523,\"seq\":76,\"host\":\"00000000000000000000000000000001\",\"view\":0,\"committed\":\"3\"},{\"_type\":\"frontier\",\"at\":523,\"seq\":77,\"host\":\"00000000000000000000000000000001\",\"era\":1,\"view\":0,\"retained_era\":1,\"retained_view\":0,\"status\":0,\"faulted\":false,\"is_primary\":true,\"primary\":\"00000000000000000000000000000001\",\"accepted\":\"3\",\"committed\":\"3\",\"applied\":\"3\",\"checkpoint\":\"0\",\"revision\":\"8\"},{\"_type\":\"msg_send\",\"at\":523,\"seq\":78,\"id\":7,\"from\":\"00000000000000000000000000000001\",\"to\":\"00000000000000000000000000000002\",\"sent\":523,\"arrive\":535,\"bytes\":29},{\"_type\":\"msg_send\",\"at\":523,\"seq\":79,\"id\":8,\"from\":\"00000000000000000000000000000001\",\"to\":\"00000000000000000000000000000003\",\"sent\":523,\"arrive\":538,\"bytes\":29},{\"_type\":\"msg_recv\",\"at\":525,\"seq\":80,\"id\":5,\"from\":\"00000000000000000000000000000003\",\"to\":\"00000000000000000000000000000001\",\"outcome\":\"ignored\"},{\"_type\":\"frontier\",\"at\":525,\"seq\":81,\"host\":\"00000000000000000000000000000001\",\"era\":1,\"view\":0,\"retained_era\":1,\"retained_view\":0,\"status\":0,\"faulted\":false,\"is_primary\":true,\"primary\":\"00000000000000000000000000000001\",\"accepted\":\"3\",\"committed\":\"3\",\"applied\":\"3\",\"checkpoint\":\"0\",\"revision\":\"9\"},{\"_type\":\"journal_write\",\"at\":535,\"seq\":82,\"host\":\"00000000000000000000000000000002\",\"bytes\":220},{\"_type\":\"log_write\",\"at\":535,\"seq\":83,\"host\":\"00000000000000000000000000000002\",\"slot\":3,\"era\":1,\"view\":0,\"msb\":\"1\",\"lsb\":\"1\"},{\"_type\":\"msg_recv\",\"at\":535,\"seq\":84,\"id\":7,\"from\":\"00000000000000000000000000000001\",\"to\":\"00000000000000000000000000000002\",\"outcome\":\"answered\"},{\"_type\":\"commit\",\"at\":535,\"seq\":85,\"host\":\"00000000000000000000000000000002\",\"view\":0,\"committed\":\"3\"},{\"_type\":\"frontier\",\"at\":535,\"seq\":86,\"host\":\"00000000000000000000000000000002\",\"era\":1,\"view\":0,\"retained_era\":1,\"retained_view\":0,\"status\":0,\"faulted\":false,\"is_primary\":false,\"primary\":\"00000000000000000000000000000001\",\"accepted\":\"3\",\"committed\":\"3\",\"applied\":\"3\",\"checkpoint\":\"0\",\"revision\":\"9\"},{\"_type\":\"log_write\",\"at\":538,\"seq\":87,\"host\":\"00000000000000000000000000000003\",\"slot\":3,\"era\":1,\"view\":0,\"msb\":\"1\",\"lsb\":\"1\"},{\"_type\":\"msg_recv\",\"at\":538,\"seq\":88,\"id\":8,\"from\":\"00000000000000000000000000000001\",\"to\":\"00000000000000000000000000000003\",\"outcome\":\"answered\"},{\"_type\":\"commit\",\"at\":538,\"seq\":89,\"host\":\"00000000000000000000000000000003\",\"view\":0,\"committed\":\"3\"},{\"_type\":\"frontier\",\"at\":538,\"seq\":90,\"host\":\"00000000000000000000000000000003\",\"era\":1,\"view\":0,\"retained_era\":1,\"retained_view\":0,\"status\":0,\"faulted\":false,\"is_primary\":false,\"primary\":\"00000000000000000000000000000001\",\"accepted\":\"3\",\"committed\":\"3\",\"applied\":\"3\",\"checkpoint\":\"0\",\"revision\":\"10\"},{\"_type\":\"frontier\",\"at\":539,\"seq\":91,\"host\":\"00000000000000000000000000000002\",\"era\":1,\"view\":0,\"retained_era\":1,\"retained_view\":0,\"status\":0,\"faulted\":false,\"is_primary\":false,\"primary\":\"00000000000000000000000000000001\",\"accepted\":\"3\",\"committed\":\"3\",\"applied\":\"3\",\"checkpoint\":\"0\",\"revision\":\"10\"},{\"_type\":\"tick\",\"at\":539,\"seq\":92,\"host\":\"00000000000000000000000000000002\",\"next_due\":660},{\"_type\":\"frontier\",\"at\":543,\"seq\":93,\"host\":\"00000000000000000000000000000003\",\"era\":1,\"view\":0,\"retained_era\":1,\"retained_view\":0,\"status\":0,\"faulted\":false,\"is_primary\":false,\"primary\":\"00000000000000000000000000000001\",\"accepted\":\"3\",\"committed\":\"3\",\"applied\":\"3\",\"checkpoint\":\"0\",\"revision\":\"11\"},{\"_type\":\"tick\",\"at\":543,\"seq\":94,\"host\":\"00000000000000000000000000000003\",\"next_due\":644},{\"_type\":\"frontier\",\"at\":560,\"seq\":95,\"host\":\"00000000000000000000000000000001\",\"era\":1,\"view\":0,\"retained_era\":1,\"retained_view\":0,\"status\":0,\"faulted\":false,\"is_primary\":true,\"primary\":\"00000000000000000000000000000001\",\"accepted\":\"3\",\"committed\":\"3\",\"applied\":\"3\",\"checkpoint\":\"0\",\"revision\":\"10\"},{\"_type\":\"tick\",\"at\":560,\"seq\":96,\"host\":\"00000000000000000000000000000001\",\"next_due\":668}]}";

/**
 * Assembles one generator over a fresh storage substrate.
 *
 * @param {object} spec
 * @param {string} spec.seed the universe's seed string
 * @param {string} spec.runId the run id stamped into every envelope
 * @param {number} [spec.slabMs] the slab window, logical ms
 * @param {() => import("../web/store.mjs").HostStorage} [spec.storage] a fresh substrate factory (one per universe)
 * @returns {Promise<import("../web/tape/generator.mjs").TapeGenerator>}
 */
async function makeGenerator(spec) {
  const bytes = await uvrWasmBytes();
  return createTapeGenerator({
    bytes,
    storage: (spec.storage ?? pageStorage)(),
    seed: spec.seed,
    runId: spec.runId,
    slabMs: spec.slabMs,
  });
}

/**
 * Generates `count` consecutive slabs and frees the universe.
 *
 * @param {object} spec
 * @param {string} spec.seed
 * @param {string} spec.runId
 * @param {number} [spec.slabMs]
 * @param {number} spec.count how many slabs to cut
 * @param {() => import("../web/store.mjs").HostStorage} [spec.storage]
 * @returns {Promise<TapeSlab[]>}
 */
async function generateSlabs(spec) {
  const generator = await makeGenerator(spec);
  try {
    /** @type {TapeSlab[]} */
    const slabs = [];
    for (let index = 0; index < spec.count; index += 1) {
      slabs.push(generator.generate());
    }
    return slabs;
  } finally {
    generator.free();
  }
}

/**
 * The facts of one `_type` inside a slab.
 *
 * @param {TapeSlab} slab
 * @param {string} type
 * @returns {TapeEvent[]}
 */
function ofType(slab, type) {
  return slab.events.filter((event) => event._type === type);
}

/**
 * Registers the tape generator batteries.
 *
 * @returns {void}
 */
export function registerTapeGenerateTests() {
  test("tape-generate.same-seed-and-topology-give-byte-identical-slabs-0-2", async () => {
    const first = await generateSlabs({ seed: DEFAULT_SEED, runId: "det", count: 3 });
    const second = await generateSlabs({ seed: DEFAULT_SEED, runId: "det", count: 3 });
    assertEqual(first.length, 3, "the first run cut three slabs");
    assertEqual(second.length, 3, "the second run cut three slabs");
    for (let index = 0; index < 3; index += 1) {
      const a = first[index];
      const b = second[index];
      if (a === undefined || b === undefined) {
        throw new Error(`slab ${index} exists in both runs`);
      }
      assertEqual(a.index, index, `the slab carries its own index (${index})`);
      assertEqual(
        JSON.stringify(a),
        JSON.stringify(b),
        `slab ${index} of two independent runs is byte-identical`,
      );
    }
    assertEqual(
      first.map((slab) => JSON.stringify(slab)).join(""),
      second.map((slab) => JSON.stringify(slab)).join(""),
      "the concatenation of slabs 0-2 is byte-identical (the determinism law)",
    );
  });

  test("tape-generate.golden-tape-pinned-serialisation-stands-in-both-runners", async () => {
    const slabs = await generateSlabs({
      seed: GOLDEN_SEED,
      runId: GOLDEN_RUN_ID,
      slabMs: GOLDEN_SLAB_MS,
      count: 1,
    });
    const slab = slabs[0];
    if (slab === undefined) {
      throw new Error("the golden slab exists");
    }
    assertEqual(
      JSON.stringify(slab),
      GOLDEN_TAPE,
      "the golden tape reproduces its pinned serialisation byte for byte",
    );
    assertEqual(slab.seed, GOLDEN_SEED, "the golden slab carries its pinned seed");
    assertEqual(slab.run_id, GOLDEN_RUN_ID, "the golden slab carries its pinned run id");
    assertEqual(slab.config.slab_ms, GOLDEN_SLAB_MS, "the golden slab carries its pinned window");
  });

  test("tape-generate.half-open-window-puts-an-event-at-to-into-the-next-slab", async () => {
    const slabs = await generateSlabs({
      seed: DEFAULT_SEED,
      runId: "window",
      slabMs: 500,
      count: 2,
    });
    const zero = slabs[0];
    const one = slabs[1];
    if (zero === undefined || one === undefined) {
      throw new Error("both slabs exist");
    }
    assertEqual(zero.from, 0, "slab 0 opens at zero");
    assertEqual(zero.to, 500, "slab 0 closes at its window end");
    assertEqual(one.from, zero.to, "slab 1 opens exactly where slab 0 closed");
    assertEqual(one.to, 1000, "slab 1 closes at its own window end");
    for (const event of zero.events) {
      assert(
        event.at < zero.to,
        `slab 0 holds no event at or after its end: seq ${String(event.seq)} at ${String(event.at)}`,
      );
      assert(event.at >= zero.from, `slab 0 holds no event before its start: at ${String(event.at)}`);
    }
    for (const event of one.events) {
      assert(
        event.at >= one.from && event.at < one.to,
        `slab 1 holds its own half-open window: seq ${String(event.seq)} at ${String(event.at)}`,
      );
    }
    // The prime's first client dispatch lands at exactly 500: the event
    // AT the seam belongs to the next slab, never the closing one.
    const atSeam = one.events.filter((event) => event.at === 500);
    assert(atSeam.length >= 1, "an event sits exactly at the seam value");
    assert(
      ofType(one, "client").some((event) => event.at === 500),
      "the client dispatch at exactly `to` belongs to the next slab",
    );
    assertEqual(
      zero.events.filter((event) => event.at === 500).length,
      0,
      "the closing slab holds nothing at exactly `to`",
    );
  });

  test("tape-generate.genesis-membership-leads-slab-zero-and-every-event-validates", async () => {
    const slabs = await generateSlabs({
      seed: DEFAULT_SEED,
      runId: "shape",
      slabMs: 1000,
      count: 1,
    });
    const slab = slabs[0];
    if (slab === undefined) {
      throw new Error("the slab exists");
    }
    // The envelope: B0-valid, literal keys in schema field order, frozen.
    assertEqual(
      validateTapeSlab(slab).length,
      0,
      "the envelope validates against the B0 slab schema",
    );
    assertEqual(
      Object.keys(slab).join(","),
      "_type,run_id,index,from,to,first_seq,last_seq,seed,seed_hash,topology,config,events",
      "the envelope's literal keys sit in the schema's field order",
    );
    assert(Object.isFrozen(slab), "the envelope is frozen");
    // Genesis: the membership leads slab 0 at seq 0, the roster in 32-hex.
    const first = slab.events[0];
    if (first === undefined) {
      throw new Error("slab 0 is non-empty: the genesis membership exists");
    }
    assertEqual(first._type, "membership", "the genesis membership leads slab 0");
    assertEqual(first.at, 0, "the membership is stamped at the universe's origin");
    assertEqual(first.seq, 0, "the membership takes the first emission sequence");
    const members = first.members;
    assert(Array.isArray(members) && members.length === 3, "the roster is the three-member genesis");
    if (Array.isArray(members)) {
      const [m0] = members;
      assert(m0 !== undefined, "the first member exists");
      assertEqual(
        String(m0.system),
        "00000000000000000000000000000001",
        "the first member's system is its 32-hex identity",
      );
      assertEqual(String(m0.weight), "1", "the first member carries unit weight");
    }
    // Every event validates, sits frozen, and stamps `seq` in emission
    // order: `(at, seq)` is the slab's total order.
    assert(slab.events.length > 1, "the slab carries facts beyond the membership");
    assertEqual(slab.first_seq, 0, "slab 0 opens at sequence zero");
    assertEqual(slab.last_seq, slab.events.length - 1, "slab 0's last_seq is its last emission");
    let previousAt = -1;
    for (let index = 0; index < slab.events.length; index += 1) {
      const event = slab.events[index];
      if (event === undefined) {
        throw new Error(`event ${index} exists`);
      }
      assertEqual(
        validateTapeEvent({ ...event }).length,
        0,
        `event ${index} (${event._type}) validates against the B0 event schema`,
      );
      assert(Object.isFrozen(event), `event ${index} is frozen`);
      assertEqual(event.seq, index, `event ${index} carries its emission sequence`);
      assert(
        event.at >= previousAt,
        `at never runs backwards: seq ${String(event.seq)} at ${String(event.at)} after ${String(previousAt)}`,
      );
      previousAt = event.at;
    }
    assertEqual(
      Object.keys(slab.events[1] ?? {}).slice(0, 3).join(","),
      "_type,at,seq",
      "the stamped key order opens with _type, at, seq before the fact fields",
    );
  });

  test("tape-generate.the-seam-continuity-carries-first-seq-and-from-without-a-reboot", async () => {
    const slabs = await generateSlabs({
      seed: DEFAULT_SEED,
      runId: "seam",
      slabMs: 1000,
      count: 2,
    });
    const zero = slabs[0];
    const one = slabs[1];
    if (zero === undefined || one === undefined) {
      throw new Error("both slabs exist");
    }
    assertEqual(one.first_seq, zero.last_seq + 1, "the seam carries first_seq = last_seq + 1");
    assertEqual(one.from, zero.to, "the seam carries from = to");
    assertEqual(one.index, 1, "the second slab takes the next index");
    assertEqual(ofType(one, "membership").length, 0, "the universe never re-boots: no second membership");
    let expected = one.first_seq;
    for (const event of one.events) {
      assertEqual(event.seq, expected, `slab 1's sequences continue unbroken from slab 0`);
      expected += 1;
    }
    assertEqual(expected - 1, one.last_seq, "slab 1's last_seq is its last emission");
    // The universe beyond the seam keeps living: facts stamped after the
    // cut still name the same roster and the same seed words.
    assertEqual(one.seed, zero.seed, "the seam never re-seeds");
    assertEqual(one.seed_hash, zero.seed_hash, "the seam carries the same seed hash");
    assert(
      one.events.length >= 1,
      "slab 1 carries facts generated by the SAME universe object",
    );
  });

  test("tape-generate.a-different-seed-gives-a-different-tape-smoke", async () => {
    const golden = await generateSlabs({
      seed: GOLDEN_SEED,
      runId: "smoke",
      slabMs: 1000,
      count: 1,
    });
    const other = await generateSlabs({
      seed: "not-the-golden-seed",
      runId: "smoke",
      slabMs: 1000,
      count: 1,
    });
    const a = golden[0];
    const b = other[0];
    if (a === undefined || b === undefined) {
      throw new Error("both slabs exist");
    }
    assert(a.seed_hash !== b.seed_hash, "different seeds hash differently");
    assert(
      JSON.stringify(a) !== JSON.stringify(b),
      "a different seed gives a different tape (smoke over one sample, never a theorem)",
    );
  });

  test("tape-generate.the-dispatch-guard-names-a-fault-and-the-slab-still-cuts", async () => {
    // A substrate whose write-through key (the three-part bare key) fails
    // closed: the barrier names its refusal, the fault escapes the
    // dispatch, and the generator's guard records it as a `fault` fact
    // while the slab still cuts normally.
    /**
     * @returns {import("../web/store.mjs").HostStorage & { raw: Map<string, string> }}
     */
    const poisoned = () => {
      const raw = pageStorage();
      return {
        get length() {
          return raw.length;
        },
        key: raw.key,
        getItem: raw.getItem,
        removeItem: raw.removeItem,
        setItem: (key, value) => {
          if (key.split(":").length === 3) {
            throw new Error("the substrate refused the write-through");
          }
          raw.setItem(key, value);
        },
        raw: raw.raw,
      };
    };
    const slabs = await generateSlabs({
      seed: DEFAULT_SEED,
      runId: "fault",
      slabMs: 1000,
      count: 1,
      storage: poisoned,
    });
    const slab = slabs[0];
    if (slab === undefined) {
      throw new Error("the slab exists");
    }
    assertEqual(validateTapeSlab(slab).length, 0, "a faulted run still cuts a valid envelope");
    const faults = ofType(slab, "fault");
    assert(faults.length >= 1, "the dispatch guard recorded the fault");
    const fault = faults[0];
    if (fault === undefined) {
      throw new Error("the first fault exists");
    }
    assert(
      String(fault.action).includes("journal write-through failed"),
      `the fault names the failure: ${String(fault.action)}`,
    );
    assertEqual(
      /^[0-9a-f]{32}$/.test(String(fault.host)),
      true,
      "the fault names the faulting host in 32-hex",
    );
    const refuses = ofType(slab, "refuse").filter((event) => event.at === fault.at);
    assert(
      refuses.length >= 1,
      "the refusal of the same dispatch accompanies the fault at the same logical time",
    );
    // The universe survived: facts keep flowing after the guard.
    assert(slab.last_seq >= slab.first_seq, "the faulted slab still closes its sequence range");
  });

  test("tape-generate.a-default-run-carries-its-tick-facts", async () => {
    // The dormant-glyph question at the seam: of the three glyphs the
    // front end found dormant in a default run, `msg_drop` (no cuts in a
    // static topology) and `fault` (nothing faults in a default run) are
    // dormant BY DESIGN — but every tick dispatch re-arms its chain and
    // stamps `{host, next_due}` at the run-clock seam, so a default run
    // MUST carry its tick facts. A silent tick loss between emitter and
    // slab is a backend defect (the gap check's reproduction: 0 ticks
    // over 2764 events before the fix).
    const slabs = await generateSlabs({ seed: DEFAULT_SEED, runId: "ticks", count: 3 });
    assertEqual(slabs.length, 3, "three default slabs were cut");
    let total = 0;
    for (const slab of slabs) {
      const ticks = slab.events.filter((event) => event._type === "tick");
      total += ticks.length;
      assert(
        ticks.length >= 100,
        `slab ${String(slab.index)} carries its tick chains' facts: ${String(ticks.length)}`,
      );
      for (const tick of ticks) {
        assertEqual(
          validateTapeEvent({ ...tick }).length,
          0,
          `the tick fact validates against the B0 event schema: ${JSON.stringify(tick)}`,
        );
        assertEqual(
          /^[0-9a-f]{32}$/.test(String(tick.host)),
          true,
          "the tick stamps its host in 32-hex",
        );
        assert(
          Number(tick.next_due) > Number(tick.at),
          `next_due is the chain's re-arm beyond the fired tick: at ${String(tick.at)} next_due ${String(tick.next_due)}`,
        );
      }
    }
    assert(total >= 300, `the run's tick chains are all on the tape: ${String(total)} tick facts`);
    // The other two dormancies, pinned as the CORRECT absence for a
    // default run: no cut ever crossed, nothing ever faulted.
    const drops = slabs.flatMap((slab) => slab.events.filter((event) => event._type === "msg_drop"));
    const faults = slabs.flatMap((slab) => slab.events.filter((event) => event._type === "fault"));
    assertEqual(drops.length, 0, "a static topology drops nothing — the glyph is dormant by design");
    assertEqual(faults.length, 0, "a default run faults nothing — the glyph is dormant by design");
  });

  test("tape-generate.generator-source-is-timer-free-and-ambient-random-free", async () => {
    const response = await fetch(new URL("../web/tape/generator.mjs", import.meta.url));
    assert(
      response.ok,
      `web/tape/generator.mjs fetches for the scan (HTTP ${String(response.status)})`,
    );
    const source = await response.text();
    assert(
      !/\bMath\s*\.\s*random\s*\(/.test(source),
      "the generator never invokes the ambient random call",
    );
    assert(
      !/getRandomValues\s*\(/.test(source),
      "the generator never invokes the crypto random draw",
    );
    assert(
      !/\bsetTimeout\s*\(|\bsetInterval\s*\(/.test(source),
      "the generator arms no timer: the core stays timer-free (decision-log entry 3)",
    );
    assert(
      /DEFAULT_SEED/.test(source),
      "the generator starts every universe from the seed doctrine's default",
    );
  });
}
