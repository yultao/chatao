import type { MessageMention } from './mentions.js';
import { mentionsFromMessage, parseAnnotatedMentions } from './mentions.js';

/**
 * Flow graphs. A room stores only a flow id (or none). It does not keep run
 * state, and it does not decide mentions.
 *
 * Every flow is a graph: bot nodes, one optional human node, optional
 * system nodes, directed edges. Mentions on a send are exactly the
 * sender's outgoing targets on that graph, with join exceptions.
 *
 * A system node with `systemOp: 'join'` is a non-AI Joiner: it waits
 * until every bot with an edge into it has replied in the current round,
 * then the executor returns a `systemMessage` bundling the human ask and
 * each inbound bot's latest reply, mentioning the Joiner's one outgoing
 * target. Worker replies into a Joiner clear peer mentions and wake
 * nobody directly. The round boundary is the Joiner's previous system
 * message. No timeout: a silent inbound bot means the Joiner never fires.
 * A Joiner's outgoing edge may point at a Decisioner, which then
 * evaluates its rules on the bundle text.
 *
 * A system node with `systemOp: 'decision'` is a non-AI Decisioner: it
 * takes exactly one inbound edge (bot or system) and branches on rules
 * evaluated against the upstream output — fields from its last ```json
 * fenced block plus `text`, the full upstream text. The first matching
 * rule's label selects the conditional outgoing edge; no match (incl.
 * a missing/unparseable json block) takes the `else` edge. The executor
 * returns a `[Decisioner] <label> — <reason>` system message packaging
 * the upstream output and mentioning the branch target. `maxRounds` on
 * the Decisioner caps repeated same-label routes to a bot since the
 * last human message; beyond the cap the `else` edge is taken instead.
 *
 * Legacy: a bot node marked `join: 'all'` is an aggregator, mentioned
 * only by the reply that completes its join. Earlier replies clear peer
 * mentions and wake nobody. When the aggregator then speaks, that
 * message is its summary: it addresses its outgoing targets except the
 * bots it collected from, so a dispatcher that is its own aggregator
 * does not fan out again until its next message.
 *
 * A bot's outgoing edges may instead be conditional: every edge carries
 * a label, exactly one is `else`, and the bot's message ends with
 * `ROUTE: <label>`. Only the matching target is mentioned; a missing or
 * unrecognized label takes the `else` edge. `maxRounds` on that bot caps
 * how many times one non-`else` label may route to another bot since the
 * last human message; beyond the cap the `else` edge is taken instead.
 *
 * Chain, Collect, and Check are seeded graphs (below), not special code. This
 * does not decide whether a bot replies.
 */

/** Seeded Chain flow id. The flow itself is `CHAIN_FLOW_GRAPH`. */
export const CHAIN_FLOW_ID = 'flow_seed_chain';

/** Seeded Collect flow id. The flow itself is `COLLECT_FLOW_GRAPH`. */
export const COLLECT_FLOW_ID = 'flow_seed_collect';

/** Seeded Check flow id. The flow itself is `CHECK_FLOW_GRAPH`. */
export const CHECK_FLOW_ID = 'flow_seed_check';

/** Node id of the single human participant. Bot nodes use the bot id. */
export const HUMAN_NODE_ID = 'human';

/** One Decisioner branch rule: label + DSL expression (see below). */
export interface FlowDecisionRule {
  label: string;
  expression: string;
}

export interface FlowNode {
  id: string;
  kind: 'bot' | 'human' | 'system';
  /**
   * System nodes only: the deterministic operation this node performs —
   * `join` (Joiner: wait for all inbound bots, bundle replies) or
   * `decision` (Decisioner: branch on rules over the upstream output).
   * A system node is not a bot: no registration, membership, or duty.
   */
  systemOp?: 'join' | 'decision';
  /**
   * Decisioner nodes only: ordered branch rules. Each non-`else`
   * conditional outgoing label has exactly one rule; the first rule
   * whose expression matches the upstream output selects that branch.
   */
  rules?: FlowDecisionRule[];
  /**
   * Aggregator (bot nodes only): mentioned only once every bot with an
   * edge into this node has replied since this node last spoke. Absent
   * means the node reacts to each sender immediately.
   */
  join?: 'all';
  /**
   * Conditional-routing loop guard (bot or Decisioner nodes): at most
   * this many sends with the same non-`else` label (ROUTE label for a
   * bot, matched rule label for a Decisioner) to a bot target since the
   * last human message. The next such send takes the `else` edge instead.
   */
  maxRounds?: number;
  /**
   * Canvas editor layout only. The executor ignores it; absent means the
   * editor auto-layouts the node.
   */
  position?: { x: number; y: number };
}

export interface FlowEdge {
  from: string;
  to: string;
  /**
   * Branch label. Absent means unconditional. A bot's or Decisioner's
   * outgoing edges are either all unconditional or all conditional, with
   * unique labels and exactly one `else`; a bot selects one with a final
   * `ROUTE: <label>` line, a Decisioner by its rules. Labels are stored
   * lowercase.
   */
  condition?: string;
}

export interface FlowGraph {
  nodes: FlowNode[];
  edges: FlowEdge[];
}

/**
 * Seeded Chain graph: Brief → Outline → Compose → Polish. Polish has no
 * outgoing edge, so its reply clears peer mentions and the human sees
 * that summary. No human node — a human send keeps its own mentions.
 */
export const CHAIN_FLOW_GRAPH: FlowGraph = {
  nodes: [
    { id: 'bot_seed_brief', kind: 'bot' },
    { id: 'bot_seed_outline', kind: 'bot' },
    { id: 'bot_seed_compose', kind: 'bot' },
    { id: 'bot_seed_polish', kind: 'bot' },
  ],
  edges: [
    { from: 'bot_seed_brief', to: 'bot_seed_outline' },
    { from: 'bot_seed_outline', to: 'bot_seed_compose' },
    { from: 'bot_seed_compose', to: 'bot_seed_polish' },
  ],
};

export const COLLECT_JOIN_NODE_ID = 'sys_join_collect';

/**
 * Seeded Collect graph, one phase per bot:
 * human → Dispatcher → Survey / Researcher → Joiner(system) → Reviewer → human.
 * The Joiner waits for both workers, then bundles the ask and both
 * replies into one system message mentioning Reviewer. Bot ids are the
 * historical seed ids (dispatch / survey / review) plus researcher;
 * display names come from each bot process on register.
 */
export const COLLECT_FLOW_GRAPH: FlowGraph = {
  nodes: [
    { id: HUMAN_NODE_ID, kind: 'human' },
    { id: 'bot_seed_dispatcher', kind: 'bot' },
    { id: 'bot_seed_survey', kind: 'bot' },
    { id: 'bot_seed_researcher', kind: 'bot' },
    { id: COLLECT_JOIN_NODE_ID, kind: 'system', systemOp: 'join' },
    { id: 'bot_seed_reviewer', kind: 'bot' },
  ],
  edges: [
    { from: HUMAN_NODE_ID, to: 'bot_seed_dispatcher' },
    { from: 'bot_seed_dispatcher', to: 'bot_seed_survey' },
    { from: 'bot_seed_dispatcher', to: 'bot_seed_researcher' },
    { from: 'bot_seed_survey', to: COLLECT_JOIN_NODE_ID },
    { from: 'bot_seed_researcher', to: COLLECT_JOIN_NODE_ID },
    { from: COLLECT_JOIN_NODE_ID, to: 'bot_seed_reviewer' },
    { from: 'bot_seed_reviewer', to: HUMAN_NODE_ID },
  ],
};

export const CHECK_DECISION_NODE_ID = 'sys_decision_check';

/**
 * Seeded Check graph (quality gate):
 * human → Worker → Checker → Decisioner, which branches on the verdict
 * in Checker's trailing ```json block — PASS passes to the human, FAIL
 * revises back to Worker, and a missing/invalid verdict takes `else`
 * to the human. At most 3
 * revise rounds per human message (`maxRounds` on the Decisioner).
 */
export const CHECK_FLOW_GRAPH: FlowGraph = {
  nodes: [
    { id: HUMAN_NODE_ID, kind: 'human' },
    { id: 'bot_seed_worker', kind: 'bot' },
    { id: 'bot_seed_checker', kind: 'bot' },
    {
      id: CHECK_DECISION_NODE_ID,
      kind: 'system',
      systemOp: 'decision',
      maxRounds: 3,
      rules: [
        { label: 'pass', expression: 'verdict == "PASS"' },
        { label: 'revise', expression: 'verdict == "FAIL"' },
      ],
    },
  ],
  edges: [
    { from: HUMAN_NODE_ID, to: 'bot_seed_worker' },
    { from: 'bot_seed_worker', to: 'bot_seed_checker' },
    { from: 'bot_seed_checker', to: CHECK_DECISION_NODE_ID },
    { from: CHECK_DECISION_NODE_ID, to: HUMAN_NODE_ID, condition: 'pass' },
    { from: CHECK_DECISION_NODE_ID, to: 'bot_seed_worker', condition: 'revise' },
    { from: CHECK_DECISION_NODE_ID, to: HUMAN_NODE_ID, condition: 'else' },
  ],
};

export interface FlowMember {
  id: string;
  kind: string;
  displayName?: string;
}

/** One message already stored in the room. Joiner/Decisioner progress reads these. */
export interface FlowTranscriptMessage {
  sender: { id: string; kind: string };
  text?: string;
  mentions?: readonly MessageMention[];
}

export interface ApplyFlowInput {
  sender: { id: string; kind: string };
  /** The graph saved on the room's flow. */
  graph?: FlowGraph | null;
  text: string;
  /** Model mentions already resolved for this send (structured + annotated). */
  mentions?: readonly MessageMention[];
  /** Roster used to label targets. Human targets expand to user members. */
  members?: readonly FlowMember[];
  /**
   * Messages already stored, oldest first. Joiner/Decisioner progress is recomputed
   * from this. The room does not store this list.
   */
  priorMessages?: readonly FlowTranscriptMessage[];
}

export interface ApplyFlowResult {
  text: string;
  mentions: MessageMention[];
  /** True when the graph replaced mentions or cleared peer mentions. */
  applied: boolean;
  /**
   * Present when this send completed a system Joiner or reached a
   * Decisioner. The caller persists and broadcasts it after the
   * triggering message, with sender `{ id: senderId, kind: 'system' }`
   * and the given displayName ('Joiner' / 'Decisioner'). Its mentions
   * wake the downstream node through normal mention auto-act.
   */
  systemMessage?: FlowSystemMessage;
}

export interface FlowSystemMessage {
  /** The system node id; also the stored message's sender id. */
  senderId: string;
  /** User-visible sender name: 'Joiner' or 'Decisioner'. */
  displayName: string;
  text: string;
  mentions: MessageMention[];
}

export type FlowGraphValidation =
  | { ok: true; graph: FlowGraph }
  | { ok: false; message: string };

export function emptyFlowGraph(): FlowGraph {
  return { nodes: [], edges: [] };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

/**
 * Decisioner rule DSL. Hand-written tokenizer/parser/evaluator — no eval.
 *
 * Grammar:
 *   expr      := orExpr
 *   orExpr    := andExpr (`or` andExpr)*
 *   andExpr   := unary (`and` unary)*
 *   unary     := `(` expr `)` | predicate
 *   predicate := field cmp literal
 *              | `text` (`contains` | `not contains` | `startsWith` |
 *                        `endsWith`) string
 *              | (`lines`|`words`|`length`)`(` `text` `)` cmp number
 *   cmp       := `>=` | `<=` | `>` | `<` | `==` | `!=`
 *   literal   := number | string (double or single quoted) | `true` | `false`
 *   field     := ident (`.` ident)*   — looked up in the json fields;
 *                the bare field `text` is the full upstream text.
 *
 * Keywords (`and`/`or`/`not`/`contains`/`startsWith`/`endsWith`) are
 * case-insensitive. A missing field or a wrong-typed comparison makes
 * that comparison false and collects a note; it never throws at
 * evaluation time. Parse errors throw with a position.
 */
export type DecisionExpression =
  | { type: 'or' | 'and'; parts: DecisionExpression[] }
  | {
      type: 'compare';
      field: string;
      op: string;
      literal: number | string | boolean;
    }
  | {
      type: 'text';
      op: 'contains' | 'not contains' | 'startsWith' | 'endsWith';
      value: string;
    }
  | { type: 'measure'; fn: 'lines' | 'words' | 'length'; op: string; value: number };

export interface DecisionEvaluation {
  matched: boolean;
  /** Missing-field / wrong-type notes collected while evaluating. */
  notes: string[];
  /** Actual values seen, keyed by field (or `lines(text)` etc.). */
  values: Record<string, string>;
}

type DecisionToken =
  | { kind: 'ident'; value: string; at: number }
  | { kind: 'number'; value: number; at: number }
  | { kind: 'string'; value: string; at: number }
  | { kind: 'op'; value: string; at: number }
  | { kind: 'punct'; value: '(' | ')' | '.'; at: number };

function tokenizeDecisionExpression(source: string): DecisionToken[] {
  const tokens: DecisionToken[] = [];
  let i = 0;
  while (i < source.length) {
    const ch = source[i]!;
    if (/\s/.test(ch)) {
      i++;
      continue;
    }
    if (ch === '(' || ch === ')' || ch === '.') {
      tokens.push({ kind: 'punct', value: ch, at: i });
      i++;
      continue;
    }
    const two = source.slice(i, i + 2);
    if (['>=', '<=', '==', '!='].includes(two)) {
      tokens.push({ kind: 'op', value: two, at: i });
      i += 2;
      continue;
    }
    if (ch === '>' || ch === '<') {
      tokens.push({ kind: 'op', value: ch, at: i });
      i++;
      continue;
    }
    if (ch === '"' || ch === "'") {
      let value = '';
      i++;
      let closed = false;
      while (i < source.length) {
        const c = source[i]!;
        if (c === '\\' && i + 1 < source.length) {
          const next = source[i + 1]!;
          value +=
            next === 'n' ? '\n' : next === 't' ? '\t' : next === 'r' ? '\r' : next;
          i += 2;
          continue;
        }
        if (c === ch) {
          closed = true;
          i++;
          break;
        }
        value += c;
        i++;
      }
      if (!closed) throw new Error('unterminated string literal');
      tokens.push({ kind: 'string', value, at: i });
      continue;
    }
    const number = /^-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?/.exec(source.slice(i));
    if (number && /[\d-]/.test(ch)) {
      tokens.push({ kind: 'number', value: Number(number[0]), at: i });
      i += number[0].length;
      continue;
    }
    const ident = /^[A-Za-z_][A-Za-z0-9_]*/.exec(source.slice(i));
    if (ident) {
      tokens.push({ kind: 'ident', value: ident[0], at: i });
      i += ident[0].length;
      continue;
    }
    throw new Error(`unexpected character ${JSON.stringify(ch)} at ${i}`);
  }
  return tokens;
}

/** Parse a Decisioner rule expression. Throws on a syntax error. */
export function parseDecisionExpression(source: string): DecisionExpression {
  const tokens = tokenizeDecisionExpression(source);
  let pos = 0;
  const peek = () => tokens[pos];
  const fail = (message: string): never => {
    const at = peek()?.at ?? source.length;
    throw new Error(`${message} at ${at} in ${JSON.stringify(source)}`);
  };
  const isKeyword = (word: string) => {
    const token = peek();
    return token?.kind === 'ident' && token.value.toLowerCase() === word;
  };

  function parseOr(): DecisionExpression {
    const parts = [parseAnd()];
    while (isKeyword('or')) {
      pos++;
      parts.push(parseAnd());
    }
    return parts.length === 1 ? parts[0]! : { type: 'or', parts };
  }
  function parseAnd(): DecisionExpression {
    const parts = [parseUnary()];
    while (isKeyword('and')) {
      pos++;
      parts.push(parseUnary());
    }
    return parts.length === 1 ? parts[0]! : { type: 'and', parts };
  }
  function parseUnary(): DecisionExpression {
    const token = peek();
    if (token?.kind === 'punct' && token.value === '(') {
      pos++;
      const inner = parseOr();
      const close = peek();
      if (close?.kind !== 'punct' || close.value !== ')') fail('expected )');
      pos++;
      return inner;
    }
    return parsePredicate();
  }
  function parseOp(): string {
    const token = peek();
    if (token?.kind !== 'op') fail('expected a comparison operator');
    pos++;
    return (token as { value: string }).value;
  }
  function parsePredicate(): DecisionExpression {
    const token = peek();
    if (token?.kind !== 'ident') fail('expected a field name');
    const name = (token as { value: string }).value;
    const lower = name.toLowerCase();
    pos++;

    // lines(text) / words(text) / length(text) cmp number
    if (lower === 'lines' || lower === 'words' || lower === 'length') {
      const open = peek();
      if (open?.kind === 'punct' && open.value === '(') {
        pos++;
        if (!isKeyword('text')) fail(`expected text inside ${lower}(...)`);
        pos++;
        const close = peek();
        if (close?.kind !== 'punct' || close.value !== ')') fail('expected )');
        pos++;
        const op = parseOp();
        const num = peek();
        if (num?.kind !== 'number') fail(`expected a number after ${lower}(text) ${op}`);
        pos++;
        return {
          type: 'measure',
          fn: lower,
          op,
          value: (num as { value: number }).value,
        };
      }
    }

    // text contains / not contains / startsWith / endsWith "str"
    if (lower === 'text') {
      let negated = false;
      if (isKeyword('not')) {
        pos++;
        negated = true;
        if (!isKeyword('contains')) fail('expected contains after not');
      }
      if (isKeyword('contains') || isKeyword('startswith') || isKeyword('endswith')) {
        const word = (peek() as { value: string }).value.toLowerCase();
        pos++;
        const str = peek();
        if (str?.kind !== 'string') fail(`expected a string after ${word}`);
        pos++;
        const op = negated
          ? 'not contains'
          : word === 'contains'
            ? 'contains'
            : word === 'startswith'
              ? 'startsWith'
              : 'endsWith';
        return { type: 'text', op, value: (str as { value: string }).value };
      }
      if (negated) fail('expected contains after not');
      // Otherwise `text` is a plain field (the upstream text) compared
      // against a literal below.
    }

    // field(.field)* cmp literal
    let field = name;
    while (peek()?.kind === 'punct' && (peek() as { value: string }).value === '.') {
      pos++;
      const part = peek();
      if (part?.kind !== 'ident') fail('expected a field name after .');
      field += `.${(part as { value: string }).value}`;
      pos++;
    }
    const op = parseOp();
    const literal = peek();
    if (literal?.kind === 'number' || literal?.kind === 'string') {
      pos++;
      return {
        type: 'compare',
        field,
        op,
        literal: (literal as { value: number | string }).value,
      };
    }
    if (literal?.kind === 'ident' && /^(true|false)$/i.test(literal.value)) {
      pos++;
      return {
        type: 'compare',
        field,
        op,
        literal: literal.value.toLowerCase() === 'true',
      };
    }
    return fail('expected a number, string, or boolean literal');
  }

  if (!tokens.length) throw new Error('empty expression');
  const ast = parseOr();
  if (pos !== tokens.length) fail('unexpected trailing input');
  return ast;
}

function renderDecisionValue(value: unknown): string {
  if (typeof value === 'string') return JSON.stringify(value);
  if (value === null) return 'null';
  if (typeof value === 'object') {
    const json = JSON.stringify(value) ?? String(value);
    return json.length > 60 ? `${json.slice(0, 57)}...` : json;
  }
  return String(value);
}

function compareValues(actual: unknown, op: string, literal: unknown): boolean | undefined {
  // undefined = wrong types for this comparison.
  if (typeof actual !== typeof literal) return undefined;
  if (typeof actual === 'boolean' && op !== '==' && op !== '!=') return undefined;
  if (typeof actual !== 'number' && typeof actual !== 'string' && typeof actual !== 'boolean') {
    return undefined;
  }
  const a = actual as number;
  const b = literal as number;
  switch (op) {
    case '>=':
      return a >= b;
    case '<=':
      return a <= b;
    case '>':
      return a > b;
    case '<':
      return a < b;
    case '==':
      return actual === literal;
    case '!=':
      return actual !== literal;
    default:
      return undefined;
  }
}

/**
 * Evaluate a Decisioner rule against upstream fields + text. Accepts a
 * source string (parsed here; syntax errors throw) or a parsed AST.
 */
export function evaluateDecisionExpression(
  expression: string | DecisionExpression,
  input: { fields?: Record<string, unknown>; text?: string },
): DecisionEvaluation {
  const ast =
    typeof expression === 'string' ? parseDecisionExpression(expression) : expression;
  const fields = input.fields ?? {};
  const text = input.text ?? '';
  const notes: string[] = [];
  const values: Record<string, string> = {};

  const run = (node: DecisionExpression): boolean => {
    switch (node.type) {
      case 'or':
        // Evaluate every part so notes/values cover the whole rule.
        return node.parts.map(run).some(Boolean);
      case 'and':
        return node.parts.map(run).every(Boolean);
      case 'text': {
        switch (node.op) {
          case 'contains':
            return text.includes(node.value);
          case 'not contains':
            return !text.includes(node.value);
          case 'startsWith':
            return text.startsWith(node.value);
          case 'endsWith':
            return text.endsWith(node.value);
        }
        return false;
      }
      case 'measure': {
        const actual =
          node.fn === 'length'
            ? text.length
            : node.fn === 'lines'
              ? text === ''
                ? 0
                : text.split('\n').length
              : text.trim() === ''
                ? 0
                : text.trim().split(/\s+/).length;
        values[`${node.fn}(text)`] = String(actual);
        return compareValues(actual, node.op, node.value) ?? false;
      }
      case 'compare': {
        let actual: unknown;
        if (node.field === 'text') {
          actual = text;
        } else {
          actual = fields;
          for (const part of node.field.split('.')) {
            if (!isRecord(actual) || !(part in actual)) {
              actual = undefined;
              break;
            }
            actual = actual[part];
          }
        }
        if (actual === undefined) {
          notes.push(`field ${node.field} is missing`);
          return false;
        }
        values[node.field] = renderDecisionValue(actual);
        const result = compareValues(actual, node.op, node.literal);
        if (result === undefined) {
          notes.push(
            `field ${node.field} is ${renderDecisionValue(actual)}, ` +
              `not comparable with ${renderDecisionValue(node.literal)}`,
          );
          return false;
        }
        return result;
      }
    }
  };

  return { matched: run(ast), notes, values };
}

/**
 * Strict graph check for creates and saves.
 * Bot ids are not looked up here — the server checks that each bot exists.
 */
export function validateFlowGraph(raw: unknown): FlowGraphValidation {
  if (!isRecord(raw)) {
    return { ok: false, message: 'graph must be an object with nodes and edges' };
  }
  if (!Array.isArray(raw.nodes)) {
    return { ok: false, message: 'graph.nodes must be an array' };
  }
  if (!Array.isArray(raw.edges)) {
    return { ok: false, message: 'graph.edges must be an array' };
  }

  const nodes: FlowNode[] = [];
  const nodeIds = new Set<string>();
  let human = false;
  for (const item of raw.nodes) {
    if (!isRecord(item) || typeof item.id !== 'string') {
      return { ok: false, message: 'each node needs an id and kind bot, human, or system' };
    }
    const id = item.id.trim();
    if (!id) {
      return { ok: false, message: 'each node needs an id and kind bot, human, or system' };
    }
    if (item.kind !== 'bot' && item.kind !== 'human' && item.kind !== 'system') {
      return { ok: false, message: 'each node needs an id and kind bot, human, or system' };
    }
    if (
      item.kind === 'system' &&
      item.systemOp !== 'join' &&
      item.systemOp !== 'decision'
    ) {
      return {
        ok: false,
        message: "a system node needs systemOp 'join' (Joiner) or 'decision' (Decisioner)",
      };
    }
    if (item.kind !== 'system' && item.systemOp !== undefined) {
      return { ok: false, message: 'only a system node can have systemOp' };
    }
    if (item.join !== undefined && (item.kind !== 'bot' || item.join !== 'all')) {
      return { ok: false, message: 'only a bot node can join, and join must be all' };
    }
    const isDecisioner = item.kind === 'system' && item.systemOp === 'decision';
    if (
      item.maxRounds !== undefined &&
      ((item.kind !== 'bot' && !isDecisioner) ||
        typeof item.maxRounds !== 'number' ||
        !Number.isInteger(item.maxRounds) ||
        item.maxRounds < 1)
    ) {
      return {
        ok: false,
        message: 'maxRounds must be a positive integer on a bot or Decisioner node',
      };
    }
    let rules: FlowDecisionRule[] | undefined;
    if (item.rules !== undefined) {
      if (!isDecisioner) {
        return { ok: false, message: 'only a Decisioner node can have rules' };
      }
      if (!Array.isArray(item.rules) || !item.rules.length) {
        return { ok: false, message: 'a Decisioner node needs at least one rule' };
      }
      rules = [];
      const ruleLabels = new Set<string>();
      for (const rule of item.rules) {
        if (
          !isRecord(rule) ||
          typeof rule.label !== 'string' ||
          typeof rule.expression !== 'string' ||
          !rule.expression.trim()
        ) {
          return {
            ok: false,
            message: 'each Decisioner rule needs a label and an expression',
          };
        }
        const label = rule.label.trim().toLowerCase();
        if (!/^[a-z0-9][a-z0-9_-]*$/.test(label) || label === 'else') {
          return {
            ok: false,
            message:
              'a Decisioner rule label must be one label of letters, digits, - or _ (not else)',
          };
        }
        if (ruleLabels.has(label)) {
          return { ok: false, message: 'Decisioner rule labels must be unique' };
        }
        ruleLabels.add(label);
        try {
          parseDecisionExpression(rule.expression);
        } catch (err) {
          return {
            ok: false,
            message: `Decisioner rule ${label}: ${err instanceof Error ? err.message : 'bad expression'}`,
          };
        }
        rules.push({ label, expression: rule.expression.trim() });
      }
    } else if (isDecisioner) {
      return { ok: false, message: 'a Decisioner node needs at least one rule' };
    }
    if (
      item.position !== undefined &&
      (!isRecord(item.position) ||
        typeof item.position.x !== 'number' ||
        typeof item.position.y !== 'number' ||
        !Number.isFinite(item.position.x) ||
        !Number.isFinite(item.position.y))
    ) {
      return { ok: false, message: 'node position must have finite x and y' };
    }
    if (item.kind === 'human') {
      if (human) return { ok: false, message: 'a flow can have only one human node' };
      if (id !== HUMAN_NODE_ID) {
        return { ok: false, message: 'the human node id must be human' };
      }
      human = true;
    } else if (id === HUMAN_NODE_ID) {
      return { ok: false, message: 'only the human node can use the human id' };
    }
    if (nodeIds.has(id)) {
      return { ok: false, message: 'a flow cannot repeat a node' };
    }
    nodeIds.add(id);
    const node: FlowNode = { id, kind: item.kind };
    if (item.systemOp === 'join' || item.systemOp === 'decision') {
      node.systemOp = item.systemOp;
    }
    if (rules) node.rules = rules;
    if (item.join === 'all') node.join = 'all';
    if (typeof item.maxRounds === 'number') node.maxRounds = item.maxRounds;
    if (isRecord(item.position)) {
      node.position = { x: item.position.x as number, y: item.position.y as number };
    }
    nodes.push(node);
  }

  const kindById = new Map(nodes.map((node) => [node.id, node.kind]));
  const nodeById = new Map(nodes.map((node) => [node.id, node]));
  const edges: FlowEdge[] = [];
  const seenEdges = new Set<string>();
  for (const item of raw.edges) {
    if (!isRecord(item) || typeof item.from !== 'string' || typeof item.to !== 'string') {
      return { ok: false, message: 'each edge needs from and to' };
    }
    const from = item.from.trim();
    const to = item.to.trim();
    if (!from || !to) return { ok: false, message: 'each edge needs from and to' };
    if (!nodeIds.has(from) || !nodeIds.has(to)) {
      return { ok: false, message: 'edge endpoints must be nodes on the flow' };
    }
    if (from === to) return { ok: false, message: 'an edge cannot point at its own node' };
    let condition: string | undefined;
    if (item.condition !== undefined) {
      if (typeof item.condition !== 'string' || !item.condition.trim()) {
        return { ok: false, message: 'edge condition must be a non-empty label' };
      }
      condition = item.condition.trim().toLowerCase();
      if (!/^[a-z0-9][a-z0-9_-]*$/.test(condition)) {
        return {
          ok: false,
          message: 'edge condition must be one label of letters, digits, - or _',
        };
      }
      const senderNode = nodeById.get(from);
      if (
        senderNode?.kind !== 'bot' &&
        !(senderNode?.kind === 'system' && senderNode.systemOp === 'decision')
      ) {
        return {
          ok: false,
          message: 'only a bot or Decisioner node can have conditional edges',
        };
      }
    }
    const key = `${from}\0${to}\0${condition ?? ''}`;
    if (seenEdges.has(key)) return { ok: false, message: 'duplicate edge' };
    seenEdges.add(key);
    const edge: FlowEdge = { from, to };
    if (condition !== undefined) edge.condition = condition;
    edges.push(edge);
  }

  // Per sender: outgoing edges are all unconditional or all conditional.
  // Conditional groups need unique labels and exactly one `else` fallback.
  const outgoingByFrom = new Map<string, FlowEdge[]>();
  for (const edge of edges) {
    const group = outgoingByFrom.get(edge.from) ?? [];
    group.push(edge);
    outgoingByFrom.set(edge.from, group);
  }
  for (const group of outgoingByFrom.values()) {
    const conditional = group.filter((edge) => edge.condition !== undefined);
    if (!conditional.length) continue;
    if (conditional.length !== group.length) {
      return {
        ok: false,
        message: "a node's outgoing edges must be all conditional or all unconditional",
      };
    }
    const labels = new Set<string>();
    for (const edge of conditional) {
      if (labels.has(edge.condition!)) {
        return { ok: false, message: 'conditional edge labels must be unique per node' };
      }
      labels.add(edge.condition!);
    }
    if (!labels.has('else')) {
      return { ok: false, message: 'conditional edges need exactly one else edge' };
    }
  }

  // System node shapes.
  // Joiner: at least two inbound edges, all from bots, and exactly one
  // outgoing edge to a bot, the human, or a Decisioner (the executor
  // chains Joiner -> Decisioner). Conditional outgoing edges from a
  // Joiner are already rejected above.
  // Decisioner: exactly one inbound edge from a bot or system node, at
  // least two conditional outgoing edges to bots/the human (unique
  // labels incl. exactly one `else`, checked above), and rule labels
  // exactly matching the non-`else` outgoing labels.
  for (const node of nodes) {
    if (node.kind !== 'system') continue;
    const inbound = edges.filter((edge) => edge.to === node.id);
    const outbound = edges.filter((edge) => edge.from === node.id);
    if (node.systemOp === 'join') {
      if (inbound.length < 2 || inbound.some((edge) => kindById.get(edge.from) !== 'bot')) {
        return {
          ok: false,
          message: 'a Joiner node needs at least two inbound edges, all from bots',
        };
      }
      const target = outbound.length === 1 ? nodeById.get(outbound[0]!.to) : undefined;
      if (
        outbound.length !== 1 ||
        (target?.kind === 'system' && target.systemOp !== 'decision')
      ) {
        return {
          ok: false,
          message:
            'a Joiner node needs exactly one outgoing edge to a bot, human, or Decisioner',
        };
      }
      continue;
    }
    // Decisioner.
    if (
      inbound.length !== 1 ||
      kindById.get(inbound[0]!.from) === 'human'
    ) {
      return {
        ok: false,
        message: 'a Decisioner node needs exactly one inbound edge, from a bot or system node',
      };
    }
    if (
      outbound.length < 2 ||
      outbound.some((edge) => edge.condition === undefined)
    ) {
      return {
        ok: false,
        message:
          'a Decisioner node needs at least two conditional outgoing edges, including exactly one else edge',
      };
    }
    if (outbound.some((edge) => kindById.get(edge.to) === 'system')) {
      return {
        ok: false,
        message: 'a Decisioner node can only branch to a bot or human',
      };
    }
    const branchLabels = new Set(
      outbound
        .map((edge) => edge.condition!)
        .filter((label) => label !== 'else'),
    );
    const ruleLabels = new Set((node.rules ?? []).map((rule) => rule.label));
    if (
      branchLabels.size !== ruleLabels.size ||
      [...branchLabels].some((label) => !ruleLabels.has(label))
    ) {
      return {
        ok: false,
        message:
          'Decisioner rule labels must exactly match the non-else outgoing edge labels (each non-else label needs one rule; else has none)',
      };
    }
  }

  return { ok: true, graph: { nodes, edges } };
}

/** Read a stored graph. Invalid JSON or an invalid graph means an empty graph. */
export function parseStoredFlowGraph(raw: unknown): FlowGraph {
  let value = raw;
  if (typeof raw === 'string') {
    if (!raw.trim()) return emptyFlowGraph();
    try {
      value = JSON.parse(raw) as unknown;
    } catch {
      return emptyFlowGraph();
    }
  }
  const parsed = validateFlowGraph(value);
  return parsed.ok ? parsed.graph : emptyFlowGraph();
}

function stripAnnotated(text: string, drop: (mention: MessageMention) => boolean): string {
  const ranges = parseAnnotatedMentions(text)
    .filter((mention) => mention.range && drop(mention))
    .map((mention) => mention.range!)
    .sort((a, b) => b.start - a.start);
  let out = text;
  for (const range of ranges) {
    if (range.start < 0 || range.end > out.length || range.start >= range.end) continue;
    out = out.slice(0, range.start) + out.slice(range.end);
  }
  return out;
}

function tidy(text: string): string {
  return text
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/** `@Name` token the annotation parser accepts (no spaces or parentheses). */
function annotationLabel(id: string, displayName?: string): string {
  const name = displayName?.trim() ?? '';
  if (name && !/[\s(@（)）]/.test(name)) return name;
  return id;
}

function formatAnnotatedMention(
  id: string,
  kind: 'bot' | 'user',
  displayName?: string,
): string {
  return `@${annotationLabel(id, displayName)} (id=${id} kind=${kind})`;
}

function withoutRanges(mentions: readonly MessageMention[]): MessageMention[] {
  return mentions.map((mention) => {
    const copy: MessageMention = { id: mention.id, kind: mention.kind };
    if (mention.displayName !== undefined) copy.displayName = mention.displayName;
    return copy;
  });
}

function senderNode(sender: { id: string; kind: string }, graph: FlowGraph): FlowNode | undefined {
  if (sender.kind === 'bot') {
    return graph.nodes.find((node) => node.kind === 'bot' && node.id === sender.id);
  }
  if (sender.kind === 'user') {
    return graph.nodes.find((node) => node.kind === 'human');
  }
  return undefined;
}

function outgoingNodes(graph: FlowGraph, fromId: string): FlowNode[] {
  const byId = new Map(graph.nodes.map((node) => [node.id, node]));
  const out: FlowNode[] = [];
  const seen = new Set<string>();
  for (const edge of graph.edges) {
    if (edge.from !== fromId || seen.has(edge.to)) continue;
    const node = byId.get(edge.to);
    if (!node) continue;
    seen.add(edge.to);
    out.push(node);
  }
  return out;
}

function outgoingEdges(graph: FlowGraph, fromId: string): FlowEdge[] {
  return graph.edges.filter((edge) => edge.from === fromId);
}

/** Last `ROUTE: <label>` line in a message, lowercased; undefined if none. */
export function parseRouteLabel(text: string): string | undefined {
  let label: string | undefined;
  for (const match of text.matchAll(
    /^\s*ROUTE\s*:\s*([A-Za-z0-9][A-Za-z0-9_-]*)\s*$/gim,
  )) {
    label = match[1]!.toLowerCase();
  }
  return label;
}

/**
 * Prior sends by `senderId` carrying ROUTE `label`, counting only since
 * the last human (user) message. A new human message resets the count.
 */
function routeRoundsSinceHuman(
  prior: readonly FlowTranscriptMessage[],
  senderId: string,
  label: string,
): number {
  let count = 0;
  for (let index = prior.length - 1; index >= 0; index--) {
    const message = prior[index]!;
    if (message.sender.kind === 'user') break;
    if (message.sender.kind !== 'bot' || message.sender.id !== senderId) continue;
    if (message.text && parseRouteLabel(message.text) === label) count++;
  }
  return count;
}

/** Bot nodes with an edge into `nodeId` — the set a join waits for. */
function incomingBotIds(graph: FlowGraph, nodeId: string): string[] {
  const kindById = new Map(graph.nodes.map((node) => [node.id, node.kind]));
  const out: string[] = [];
  for (const edge of graph.edges) {
    if (edge.to !== nodeId) continue;
    if (kindById.get(edge.from) !== 'bot') continue;
    if (!out.includes(edge.from)) out.push(edge.from);
  }
  return out;
}

/** Bot senders since `nodeId` last spoke (every bot sender if it never has). */
function spokenSince(
  prior: readonly FlowTranscriptMessage[],
  nodeId: string,
): Set<string> {
  const spoken = new Set<string>();
  for (let index = prior.length - 1; index >= 0; index--) {
    const message = prior[index]!;
    if (message.sender.kind !== 'bot') continue;
    if (message.sender.id === nodeId) break;
    spoken.add(message.sender.id);
  }
  return spoken;
}

interface BuiltMention {
  id: string;
  kind: 'bot' | 'user';
  displayName?: string;
  token: string;
}

function mentionsForTargets(
  targets: readonly FlowNode[],
  members: readonly FlowMember[] | undefined,
): BuiltMention[] {
  const built: BuiltMention[] = [];
  const seen = new Set<string>();
  for (const target of targets) {
    if (target.kind === 'bot') {
      const key = `bot:${target.id}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const member = members?.find((row) => row.id === target.id);
      const displayName = member?.displayName?.trim() || undefined;
      const row: BuiltMention = {
        id: target.id,
        kind: 'bot',
        token: formatAnnotatedMention(target.id, 'bot', displayName),
      };
      if (displayName) row.displayName = displayName;
      built.push(row);
      continue;
    }
    const users: FlowMember[] = [];
    const userIds = new Set<string>();
    for (const member of members ?? []) {
      if (member.kind !== 'user' || !member.id || userIds.has(member.id)) continue;
      userIds.add(member.id);
      users.push(member);
    }
    for (const user of users) {
      const key = `user:${user.id}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const displayName = user.displayName?.trim() || undefined;
      const row: BuiltMention = {
        id: user.id,
        kind: 'user',
        token: formatAnnotatedMention(user.id, 'user', displayName),
      };
      if (displayName) row.displayName = displayName;
      built.push(row);
    }
  }
  return built;
}

function placeMentions(
  body: string,
  built: readonly BuiltMention[],
): { text: string; mentions: MessageMention[] } {
  if (!built.length) return { text: body, mentions: [] };
  let text = body ? `${body}\n\n` : '';
  const mentions: MessageMention[] = [];
  built.forEach((item, index) => {
    if (index > 0) text += ' ';
    const start = text.length;
    text += item.token;
    const mention: MessageMention = {
      id: item.id,
      kind: item.kind,
      range: { start, end: text.length },
    };
    if (item.displayName !== undefined) mention.displayName = item.displayName;
    mentions.push(mention);
  });
  return { text, mentions };
}

function clearPeerMentions(input: ApplyFlowInput): ApplyFlowResult {
  const mentions = input.mentions ?? [];
  const text = tidy(stripAnnotated(input.text, (mention) => mention.kind === 'bot'));
  const kept = withoutRanges(mentions.filter((mention) => mention.kind !== 'bot'));
  return {
    text,
    mentions: mentionsFromMessage({ text, mentions: kept }),
    applied: true,
  };
}


/** Last ```json fenced block in a text, parsed as an object. */
function parseDecisionFields(text: string): {
  fields: Record<string, unknown>;
  note?: string;
} {
  let block: string | undefined;
  for (const match of text.matchAll(/```json[^\S\n]*\n?([\s\S]*?)```/gi)) {
    block = match[1];
  }
  if (block === undefined) {
    return { fields: {}, note: 'no ```json block in the upstream output' };
  }
  try {
    const parsed = JSON.parse(block) as unknown;
    if (!isRecord(parsed)) {
      return { fields: {}, note: 'the ```json block is not an object' };
    }
    return { fields: parsed };
  } catch {
    return { fields: {}, note: 'could not parse the ```json block' };
  }
}

/**
 * Prior Decisioner system messages from `nodeId` that took branch
 * `label`, counting only since the last human (user) message.
 */
function decisionRoundsSinceHuman(
  prior: readonly FlowTranscriptMessage[],
  nodeId: string,
  label: string,
): number {
  let count = 0;
  for (let index = prior.length - 1; index >= 0; index--) {
    const message = prior[index]!;
    if (message.sender.kind === 'user') break;
    if (message.sender.kind !== 'system' || message.sender.id !== nodeId) continue;
    const match = /^\[Decisioner\]\s+([A-Za-z0-9][A-Za-z0-9_-]*)/.exec(
      message.text ?? '',
    );
    if (match && match[1]!.toLowerCase() === label) count++;
  }
  return count;
}

function decisionReason(
  expression: string,
  evaluation: DecisionEvaluation,
  includeNotes = true,
): string {
  const values = Object.entries(evaluation.values)
    .map(([field, value]) => `${field}=${value}`)
    .join(', ');
  const notes = includeNotes ? [...new Set(evaluation.notes)] : [];
  return (
    expression +
    (values ? ` (${values})` : '') +
    (notes.length ? `; ${notes.join('; ')}` : '')
  );
}

/**
 * Decisioner branch for one upstream output (a bot reply, or a Joiner
 * bundle when chained). Rules run in order against the fields of the
 * last ```json block plus `text`; the first match selects its branch,
 * no match takes `else`. The system message packages the upstream
 * output under `[Decisioner] <label> — <reason>` and mentions the
 * branch target. `maxRounds` caps repeated same-label routes to a bot
 * since the last human message — beyond the cap, `else`.
 */
function buildDecisionSystemMessage(
  graph: FlowGraph,
  node: FlowNode,
  upstreamText: string,
  input: ApplyFlowInput,
  prior: readonly FlowTranscriptMessage[],
): FlowSystemMessage {
  const text = upstreamText.trim();
  const { fields, note: parseNote } = parseDecisionFields(text);
  const outbound = outgoingEdges(graph, node.id);
  const elseEdge = outbound.find((edge) => edge.condition === 'else');

  let label = 'else';
  let reason: string | undefined;
  const misses: string[] = [];
  const missNotes = new Set<string>();
  for (const rule of node.rules ?? []) {
    let evaluation: DecisionEvaluation;
    try {
      evaluation = evaluateDecisionExpression(rule.expression, { fields, text });
    } catch {
      // Stored graphs are validated, so this is only a defensive path.
      misses.push(`${rule.label}: ${rule.expression} (bad expression)`);
      continue;
    }
    if (evaluation.matched) {
      label = rule.label;
      reason = decisionReason(rule.expression, evaluation);
      break;
    }
    for (const note of evaluation.notes) missNotes.add(note);
    misses.push(
      `${rule.label}: ${decisionReason(rule.expression, evaluation, false)}`,
    );
  }
  if (reason === undefined) {
    reason =
      `no rule matched` +
      (misses.length ? ` — ${misses.join('; ')}` : '') +
      (missNotes.size ? `; ${[...missNotes].join('; ')}` : '') +
      (parseNote ? `; ${parseNote}` : '');
  }

  let selected = outbound.find((edge) => edge.condition === label) ?? elseEdge;
  if (selected?.condition !== label) label = selected?.condition ?? 'else';
  const selectedEdge = selected;
  const target = selectedEdge
    ? graph.nodes.find((candidate) => candidate.id === selectedEdge.to)
    : undefined;
  if (
    label !== 'else' &&
    node.maxRounds !== undefined &&
    target?.kind === 'bot' &&
    decisionRoundsSinceHuman(prior, node.id, label) >= node.maxRounds &&
    elseEdge
  ) {
    reason += ` (${label} limit reached)`;
    label = 'else';
    selected = elseEdge;
  }
  const branchTarget = selected
    ? graph.nodes.find((candidate) => candidate.id === selected.to)
    : undefined;

  const packaged = tidy(text);
  const head = `[Decisioner] ${label} — ${reason}`;
  const placed = placeMentions(
    packaged ? `${head}\n\n${packaged}` : head,
    branchTarget ? mentionsForTargets([branchTarget], input.members) : [],
  );
  return {
    senderId: node.id,
    displayName: 'Decisioner',
    text: placed.text,
    mentions: placed.mentions,
  };
}

/**
 * System Joiner completion for this send, or undefined when the join is
 * incomplete or this sender already replied in the current round. The
 * round starts after the Joiner's previous system message. The bundle
 * carries the latest human ask of the round (when there is one) and each
 * inbound bot's latest reply, in inbound-edge order.
 */
function buildJoinSystemMessage(
  graph: FlowGraph,
  joinNode: FlowNode,
  input: ApplyFlowInput,
  prior: readonly FlowTranscriptMessage[],
): FlowSystemMessage | undefined {
  const inbound = incomingBotIds(graph, joinNode.id);
  if (!inbound.includes(input.sender.id)) return undefined;

  let boundary = -1;
  for (let index = prior.length - 1; index >= 0; index--) {
    const message = prior[index]!;
    if (message.sender.kind === 'system' && message.sender.id === joinNode.id) {
      boundary = index;
      break;
    }
  }
  const round = prior.slice(boundary + 1);
  const spoken = new Set(
    round.filter((m) => m.sender.kind === 'bot').map((m) => m.sender.id),
  );
  // Duplicate reply in the same round: the join fires exactly once, on
  // the last not-yet-replied inbound bot's first reply.
  if (spoken.has(input.sender.id)) return undefined;
  if (!inbound.every((id) => id === input.sender.id || spoken.has(id))) {
    return undefined;
  }

  const latestReply = new Map<string, string>();
  for (const message of round) {
    if (message.sender.kind === 'bot' && inbound.includes(message.sender.id)) {
      latestReply.set(message.sender.id, message.text ?? '');
    }
  }
  latestReply.set(input.sender.id, input.text);

  let humanAsk: string | undefined;
  for (const message of round) {
    if (message.sender.kind === 'user' && message.text) humanAsk = message.text;
  }

  const sections = [`[Joiner complete] Collected ${inbound.length} replies.`];
  if (humanAsk) {
    sections.push(`Human ask:\n${tidy(stripAnnotated(humanAsk, () => true))}`);
  }
  for (const id of inbound) {
    const displayName =
      input.members?.find((member) => member.id === id)?.displayName?.trim() || id;
    const reply = tidy(stripAnnotated(latestReply.get(id) ?? '', () => true));
    sections.push(`--- ${displayName} ---\n${reply}`);
  }

  const outbound = outgoingEdges(graph, joinNode.id)[0];
  const downstream = outbound
    ? graph.nodes.find((node) => node.id === outbound.to)
    : undefined;
  // Joiner -> Decisioner chain: the Decisioner evaluates its rules on
  // the bundle text and speaks instead (one system message, not two).
  if (downstream?.kind === 'system' && downstream.systemOp === 'decision') {
    return buildDecisionSystemMessage(
      graph,
      downstream,
      sections.join('\n\n'),
      input,
      prior,
    );
  }
  const placed = placeMentions(
    sections.join('\n\n'),
    downstream ? mentionsForTargets([downstream], input.members) : [],
  );
  return {
    senderId: joinNode.id,
    displayName: 'Joiner',
    text: placed.text,
    mentions: placed.mentions,
  };
}

/**
 * Run a flow graph. Mentions are exactly this sender's outgoing targets
 * on the graph saved for this flow. No outgoing edges clears peer
 * mentions. A user sender matches the human node; a bot sender matches
 * that bot id; a sender with no node is unchanged.
 *
 * A send into a system Joiner clears peer mentions; when it completes
 * the join, the result also carries a `systemMessage` bundle mentioning
 * the downstream node. A send into a Decisioner likewise clears peer
 * mentions and carries the `[Decisioner]` branch message. Legacy bot
 * join targets are mentioned only by
 * the reply that completes the join (see the file header). A human
 * sender mentions legacy join targets directly —
 * the human is not gated by the barrier. Conditional outgoing edges take
 * exactly one branch, selected by the sender's `ROUTE: <label>` line
 * (see the file header); join gating still applies to that target.
 */
export function applyGraphFlow(input: ApplyFlowInput): ApplyFlowResult {
  const mentions = input.mentions ? [...input.mentions] : [];
  const unchanged = (): ApplyFlowResult => ({
    text: input.text,
    mentions,
    applied: false,
  });

  const graph = input.graph;
  if (!graph?.nodes.length) return unchanged();
  const node = senderNode(input.sender, graph);
  if (!node) return unchanged();

  const prior = input.priorMessages ?? [];
  let targets = outgoingNodes(graph, node.id);
  let limitNote: string | undefined;

  // Conditional branch: exactly one outgoing edge is taken, selected by
  // the sender's final `ROUTE: <label>` line; missing/unrecognized labels
  // take the `else` edge. `maxRounds` caps repeated non-`else` routes to
  // a bot target since the last human message — beyond the cap, `else`.
  const conditional = outgoingEdges(graph, node.id).filter(
    (edge) => edge.condition !== undefined,
  );
  if (conditional.length) {
    const label = parseRouteLabel(input.text);
    let selected =
      conditional.find((edge) => edge.condition === label) ??
      conditional.find((edge) => edge.condition === 'else');
    if (
      selected &&
      label &&
      selected.condition === label &&
      label !== 'else' &&
      node.kind === 'bot' &&
      node.maxRounds !== undefined &&
      graph.nodes.find((candidate) => candidate.id === selected!.to)?.kind === 'bot' &&
      routeRoundsSinceHuman(prior, node.id, label) >= node.maxRounds
    ) {
      selected = conditional.find((edge) => edge.condition === 'else') ?? selected;
      limitNote = `(${label} limit reached)`;
    }
    const target = selected
      ? graph.nodes.find((candidate) => candidate.id === selected.to)
      : undefined;
    targets = target ? [target] : [];
  }

  // Summary: an aggregator speaking after its join completed addresses
  // everyone except the bots it collected from. For a dispatcher that is
  // its own aggregator that clears peer mentions; for Collect's Reviewer
  // the remaining target is the human.
  if (node.kind === 'bot' && node.join === 'all') {
    const sources = incomingBotIds(graph, node.id);
    if (sources.length) {
      const spoken = spokenSince(prior, node.id);
      if (sources.every((id) => spoken.has(id))) {
        targets = targets.filter((target) => !sources.includes(target.id));
      }
    }
  }

  // System targets never receive a direct mention: the worker reply
  // stays quiet, and the Joiner/Decisioner speaks through the returned
  // system message instead.
  let systemMessage: FlowSystemMessage | undefined;
  for (const target of targets) {
    if (target.kind !== 'system') continue;
    if (target.systemOp === 'join') {
      systemMessage ??= buildJoinSystemMessage(graph, target, input, prior);
    } else if (target.systemOp === 'decision') {
      systemMessage ??= buildDecisionSystemMessage(
        graph,
        target,
        stripAnnotated(input.text, () => true),
        input,
        prior,
      );
    }
  }
  targets = targets.filter((target) => target.kind !== 'system');

  targets = targets.filter((target) => {
    if (target.kind !== 'bot' || target.join !== 'all') return true;
    if (input.sender.kind !== 'bot') return true;
    const sources = incomingBotIds(graph, target.id);
    if (!sources.length) return true;
    const spoken = spokenSince(prior, target.id);
    // Already counted in this round — only the completing reply mentions
    // the aggregator, so it wakes exactly once.
    if (spoken.has(input.sender.id)) return false;
    return sources.every((id) => id === input.sender.id || spoken.has(id));
  });

  if (!targets.length) {
    const cleared = clearPeerMentions(input);
    return systemMessage ? { ...cleared, systemMessage } : cleared;
  }

  const stripped = tidy(stripAnnotated(input.text, () => true));
  const body = limitNote
    ? stripped
      ? `${stripped}\n\n${limitNote}`
      : limitNote
    : stripped;
  const placed = placeMentions(body, mentionsForTargets(targets, input.members));
  const result: ApplyFlowResult = {
    text: placed.text,
    mentions: placed.mentions,
    applied: true,
  };
  if (systemMessage) result.systemMessage = systemMessage;
  return result;
}
