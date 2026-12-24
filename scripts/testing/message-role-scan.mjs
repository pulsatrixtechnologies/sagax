// Finds code that takes "not a bot's line" for "the person's line". A message
// has three roles (shared/outside-line.ts): "bot", "user" and "outside", and a
// role that is missing or unknown reads as "outside". A reader that tests the
// bot alone and gives every other line one answer gives that answer to a line
// nobody of this server wrote. The type cannot say so: hundreds of files carry
// @ts-nocheck, and a fallback branch passes the type check anyway.
// Read by scripts/testing/message-role.guard.test.mjs.
import { createRequire } from "node:module";
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
// Through @babel/core, as function-size-server.guard.test.ts does (#5431).
const { parse } = require(require.resolve("@babel/parser", { paths: [dirname(require.resolve("@babel/core/package.json", { paths: [fileURLToPath(new URL("../..", import.meta.url))] }))] }));

/** The bot's side of a line, in a stored message and in a model's history. */
const BOT = new Set(["bot", "assistant", "agent"]);
/** A role that says who else wrote it: a branch on one of these has thought of it. */
const NAMED = new Set(["user", "outside", "person"]);
/** The calls that answer for a line from outside (shared/outside-line.ts). */
const ASKS_OUTSIDE = /^(?:isOutsideLine|byRole|historyRole|readMessageRole)$/;
/** What a branch that means the person says. */
const PERSON = /["'`](?:user|you|person|me|human|owner)["'`]|chat\.you|\b(?:userName|person|you|mine)\b/i;
const EXITS = new Set(["ReturnStatement", "ContinueStatement", "BreakStatement", "ThrowStatement"]);
const WRAPPERS = new Set(["ParenthesizedExpression", "TSAsExpression", "TSNonNullExpression", "TSSatisfiesExpression", "TSTypeAssertion", "ChainExpression"]);
const NONE = { yes: false, no: false, named: false, tests: false, yesMixed: false, noMixed: false, root: undefined };

const bare = (node) => { while (node && WRAPPERS.has(node.type)) node = node.expression; return node; };
const nameOf = (node) => (node?.type === "Identifier" ? node.name : node?.type === "StringLiteral" ? node.value : "");
const isCall = (node) => node?.type === "CallExpression" || node?.type === "OptionalCallExpression";
const isMember = (node) => node?.type === "MemberExpression" || node?.type === "OptionalMemberExpression";
const isFunction = (node) => node?.type === "ArrowFunctionExpression" || node?.type === "FunctionExpression" || node?.type === "FunctionDeclaration";
const children = (node) => Object.entries(node).flatMap(([key, value]) => key === "loc" || key.endsWith("Comments") ? []
  : Array.isArray(value) ? value.filter((child) => typeof child?.type === "string") : typeof value?.type === "string" ? [value] : []);
const some = (node, test) => Boolean(node) && (test(node) || children(node).some((child) => some(child, test)));

/** What a function gives back when it is one expression, else undefined. */
function answerOf(node) {
  if (!isFunction(node)) return undefined;
  if (node.body.type !== "BlockStatement") return node.body;
  const [only] = node.body.body;
  return node.body.body.length === 1 && only.type === "ReturnStatement" ? only.argument : undefined;
}

/** An answer that names nobody: nothing, no, or an early way out. */
function says(node) {
  node = bare(node);
  if (!node) return false;
  switch (node.type) {
    case "NullLiteral": case "ContinueStatement": case "BreakStatement": case "ThrowStatement": case "EmptyStatement": return false;
    case "BooleanLiteral": return node.value;
    case "StringLiteral": return node.value !== "";
    case "NumericLiteral": return node.value !== 0;
    case "UnaryExpression": return node.operator !== "void" && says(node.argument);
    case "TemplateLiteral": return node.expressions.length > 0 || node.quasis.some((part) => part.value.raw !== "");
    case "Identifier": return node.name !== "undefined";
    case "ArrayExpression": return node.elements.length > 0;
    case "ObjectExpression": return node.properties.length > 0;
    case "ReturnStatement": return says(node.argument);
    case "BlockStatement": return node.body.some(says);
    default: return true;
  }
}

const leaves = (node) => Boolean(node) && (EXITS.has(node.type) || (node.type === "BlockStatement" && leaves(node.body.at(-1)))
  || (node.type === "IfStatement" && leaves(node.consequent) && leaves(node.alternate)));

/** The places of a JavaScript or TypeScript file where a line that is not a
 * bot's gets one answer, whoever wrote it. */
function scanScript(path, text) {
  const { program } = parse(text, {
    sourceType: "unambiguous", errorRecovery: true,
    plugins: ["typescript", "decorators", ...(/(?:x|\.[cm]?js)$/.test(path) ? ["jsx"] : [])],
  });
  const found = [];
  const source = (node) => text.slice(node.start, node.end).replace(/\s+/g, " ");
  const reported = new Set();
  const report = (node, form) => {
    if (reported.has(node)) return;
    reported.add(node);
    found.push({ line: node.loc.start.line, form, code: source(node).slice(0, 160) });
  };
  /** Names that stand for a role, a test of one, or a function that tests one. */
  const scopes = [new Map()];
  const known = (name) => { for (let at = scopes.length - 1; at >= 0; at -= 1) if (scopes[at].has(name)) return scopes[at].get(name); return undefined; };

  const isRole = (node) => {
    node = bare(node);
    if (isMember(node)) return nameOf(node.property) === "role";
    if (node?.type === "Identifier") return node.name === "role" || known(node.name) === "role";
    if (node?.type === "LogicalExpression") return isRole(node.left);
    return isCall(node) && node.arguments.length === 1 && /^(?:String|str|readMessageRole|historyRole)$/.test(nameOf(node.callee)) && isRole(node.arguments[0]);
  };
  const compares = (node) => {
    if (node?.type !== "BinaryExpression" || !/^[!=]==?$/.test(node.operator)) return undefined;
    const value = isRole(node.left) ? bare(node.right) : isRole(node.right) ? bare(node.left) : undefined;
    return value?.type === "StringLiteral" ? { value: value.value, equal: node.operator[0] === "=" } : undefined;
  };
  /** Whether the lines that are not a bot's pass (`yes`) or fail (`no`) a test,
   * whether it says who else it means (`named`), and whether bots' lines are
   * among those too (`yesMixed`, `noMixed`). `root`: the comparison itself. */
  const read = (node) => {
    node = bare(node);
    if (!node) return NONE;
    const compared = compares(node);
    if (compared) {
      if (BOT.has(compared.value)) return { ...NONE, yes: !compared.equal, no: compared.equal, tests: true, root: node };
      return NAMED.has(compared.value) ? { ...NONE, named: true } : NONE;
    }
    if (node.type === "UnaryExpression" && node.operator === "!") { const inner = read(node.argument); return { ...inner, yes: inner.no, no: inner.yes, yesMixed: inner.noMixed, noMixed: inner.yesMixed }; }
    if (node.type === "LogicalExpression" && node.operator !== "??") {
      const left = read(node.left);
      const right = read(node.right);
      const both = node.operator === "&&";
      const onlyBots = both && [left, right].some((side) => side.no && !side.yes);
      const everyone = !both && [left, right].some((side) => side.yes && !side.no);
      return {
        yes: !onlyBots && (left.yes || right.yes), no: !everyone && (left.no || right.no), tests: left.tests || right.tests,
        // `role === "user" || role !== "bot"` names the person and still lets everyone in
        named: (left.named || right.named) && !everyone,
        yesMixed: !(both && [left, right].some((side) => side.yes && !side.yesMixed)),
        noMixed: !(!both && [left, right].some((side) => side.no && !side.noMixed)),
        root: left.root ?? right.root,
      };
    }
    if (node.type === "Identifier") { const alias = known(node.name); return typeof alias === "object" && !alias.call ? alias : NONE; }
    if (isCall(node)) {
      if (ASKS_OUTSIDE.test(nameOf(node.callee))) return { ...NONE, named: true };
      if (isMember(node.callee) && (nameOf(node.callee.property) === "includes" || nameOf(node.callee.property) === "has") && node.arguments.some(isRole)) {
        const list = bare(node.callee.object);
        const values = list?.type === "ArrayExpression" ? list.elements.map(nameOf)
          : list?.type === "NewExpression" && nameOf(list.callee) === "Set" && list.arguments[0]?.type === "ArrayExpression" ? list.arguments[0].elements.map(nameOf)
            : list?.type === "Identifier" ? known(list.name)?.values ?? [] : [];
        if (values.some((value) => NAMED.has(value))) return { ...NONE, named: true };
        return values.some((value) => BOT.has(value)) ? { ...NONE, no: true, tests: true, root: node } : NONE;
      }
      const alias = known(nameOf(node.callee));
      return alias?.call ? alias : nameOf(node.callee) === "Boolean" ? read(node.arguments[0]) : NONE;
    }
    return NONE;
  };
  const thinksOfOutside = (node) => some(node, (child) => {
    const compared = compares(child);
    return (compared && NAMED.has(compared.value)) || (isCall(child) && ASKS_OUTSIDE.test(nameOf(child.callee)));
  });

  /** `handled`: a test around or before this place already took the person's
   * lines, or those from outside, somewhere else. */
  const judge = (tested, mixed, form, answer, handled) => {
    const nodes = (Array.isArray(answer) ? answer : [answer]).filter(Boolean);
    if (!nodes.some(says) || nodes.some(thinksOfOutside)) return;
    if ((handled || mixed) && !nodes.some((node) => PERSON.test(source(node)))) return;
    report(tested.root, form);
  };

  /** `role ?? "user"`, `{ bot: ... }[role] ?? "You"`, `(a bot's && x) || y`. */
  const fallback = (node, handled) => {
    if (node.type !== "LogicalExpression" || node.operator === "&&") return;
    const left = bare(node.left);
    if (isRole(left) && nameOf(bare(node.right)) === "user") report(node, "default");
    if (isMember(left) && left.computed && isRole(left.property) && PERSON.test(source(node.right))) report(node, "default");
    const inner = left?.type === "LogicalExpression" && left.operator === "&&" ? read(left.left) : NONE;
    if (node.operator === "||" && inner.no && !inner.yes && !inner.named && !read(node.right).tests) judge(inner, false, "else", node.right, handled);
  };

  const declare = (id, init) => {
    if (id?.type !== "Identifier" || !init) return false;
    // a named set of roles: `const BOTS = new Set(["bot"])`
    const set = (isCall(init) || init?.type === "NewExpression") && nameOf(init.callee) === "Set" ? bare(init.arguments[0]) : null;
    if (set?.type === "ArrayExpression") scopes.at(-1).set(id.name, { values: set.elements.map(nameOf) });
    const answer = answerOf(init);
    const tested = read(answer ?? init);
    if (isRole(init)) scopes.at(-1).set(id.name, "role");
    else if (tested.tests) scopes.at(-1).set(id.name, { ...tested, call: Boolean(answer) });
    else return false;
    return true;
  };
  const isTest = (parent, node) => (parent.type === "IfStatement" || parent.type === "ConditionalExpression" || /^(?:DoWhile|While|For)Statement$/.test(parent.type)) && parent.test === node;

  const visitBlock = (statements, handled) => {
    let taken = handled;
    for (const [index, statement] of statements.entries()) {
      visit(statement, undefined, taken);
      if (statement.type !== "IfStatement") continue;
      const tested = read(statement.test);
      const rest = statements.slice(index + 1);
      // `if (a bot's) { ... continue; }`, and everything after it is for the others
      if (tested.no && !tested.named && !statement.alternate && leaves(statement.consequent)) judge(tested, tested.noMixed, "rest", rest, taken);
      if (leaves(statement.consequent) && thinksOfOutside(statement.test)) taken = true;
    }
  };
  function visit(node, parent, handled) {
    if (!node) return;
    if (isFunction(node) || node.type === "ObjectMethod" || node.type === "ClassMethod") {
      if (node.type === "FunctionDeclaration") declare(node.id, node);
      scopes.push(new Map());
      for (const param of node.params) {
        if (param.type === "AssignmentPattern" && nameOf(param.left) === "role" && nameOf(bare(param.right)) === "user") report(param, "default");
        // a default in a destructured parameter: `({ role = "user" })`
        for (const prop of param.type === "ObjectPattern" ? param.properties : []) {
          if (prop.type === "ObjectProperty" && nameOf(prop.key) === "role" && prop.value?.type === "AssignmentPattern" && nameOf(bare(prop.value.right)) === "user") report(prop.value, "default");
        }
        visit(param, node, handled);
      }
      if (node.body.type === "BlockStatement") visitBlock(node.body.body, handled);
      else visit(node.body, node, handled);
      scopes.pop();
      return;
    }
    if (node.type === "BlockStatement" || node.type === "Program") {
      if (node.type === "BlockStatement") scopes.push(new Map());
      visitBlock(node.body, handled);
      if (node.type === "BlockStatement") scopes.pop();
      return;
    }
    if (node.type === "SwitchCase") {
      visit(node.test, node, handled);
      visitBlock(node.consequent, handled);
      return;
    }
    if (node.type === "VariableDeclarator" && declare(node.id, node.init)) {
      const inner = answerOf(node.init) ?? node.init;
      fallback(bare(inner), handled);
      for (const child of children(inner)) visit(child, inner, handled);
      return;
    }
    if (node.type === "ConditionalExpression" || node.type === "IfStatement") {
      const tested = read(node.test);
      if (!tested.named) {
        if (tested.yes) judge(tested, tested.yesMixed, "not a bot", node.consequent, handled);
        if (tested.no) judge(tested, tested.noMixed, "else", node.alternate, handled);
      } else if (node.type === "ConditionalExpression" && !tested.tests && compares(node.test)?.equal) {
        // `role === "user" ? "You" : "Assistant"`: a bare bot-flavoured rest answers for
        // every line that is not the person's, outside included. A chain of role tests,
        // a role value handed to a wire format, and a name from outside do not.
        const rest = bare(node.alternate);
        if (rest?.type === "StringLiteral" && /^(?:bot|assistant|agent)\b/i.test(rest.value)
            && !(parent?.type === "ObjectProperty" && /^(?:role|sender|author|who)$/.test(nameOf(parent.key)))) {
          judge({ ...tested, root: node.test }, false, "not a bot", node.alternate, handled);
        }
      }
      visit(node.test, node, handled);
      visit(node.consequent, node, handled);
      visit(node.alternate, node, handled || thinksOfOutside(node.test));
      return;
    }
    if (node.type === "SwitchStatement" && isRole(node.discriminant)) {
      const labels = node.cases.map((entry) => nameOf(entry.test));
      const at = node.cases.findIndex((entry) => !entry.test);
      // `case "user": default:` answers for the person and for everyone unknown
      const empty = (index) => node.cases[index]?.consequent.length === 0;
      const shares = (empty(at) && labels[at + 1] === "user") || (empty(at - 1) && labels[at - 1] === "user");
      const answer = node.cases.slice(Math.max(at, 0)).find((entry) => entry.consequent.length)?.consequent ?? [];
      if (at >= 0 && labels.some((label) => BOT.has(label)) && answer.some(says) && (shares || !labels.some((label) => NAMED.has(label)))) report(node.discriminant, "default");
    }
    fallback(node, handled);
    // a schema that reads a lost role as the person's
    if (node.type === "ObjectProperty" && nameOf(node.key) === "role" && some(node.value, (child) => isCall(child) && isMember(child.callee)
      && /^(?:catch|default)$/.test(nameOf(child.callee.property)) && nameOf(bare(child.arguments[0])) === "user")) report(node, "default");
    // "not a bot's" through a named test: a filter over the rows a function says are not a bot's
    if (isCall(node) && parent && !isTest(parent, node) && isMember(node.callee) && /^(?:filter|flatMap|map)$/.test(nameOf(node.callee.property)) && !handled) {
      for (const arg of node.arguments) {
        const alias = known(nameOf(arg));
        const passed = alias?.call ? alias : read(arg);
        if (passed.yes && !passed.yesMixed && !passed.named && passed.tests && !isCall(arg)) judge(passed, passed.yesMixed, "not a bot", node, false);
      }
    }
    // "not a bot's" handed on as an answer: a filter, a value, a prop
    if (parent && !isTest(parent, node) && !["LogicalExpression", "UnaryExpression", ...WRAPPERS].includes(parent.type)) {
      const tested = node.type === "Identifier" ? NONE : read(node);
      if (tested.yes && !tested.yesMixed && !tested.named && !isCall(node) && !handled) report(tested.root, "not a bot");
    }
    for (const child of children(node)) visit(child, node, handled);
  }
  visit(program, undefined, false);
  return found;
}

const NATIVE_COMMENTS = /\/\*[\s\S]*?\*\/|(?<=^|\s)\/\/.*$/gm;
const NATIVE_BOT = String.raw`(?:Message\.)?(?:Role)?\.(?:bot|BOT)\b`;
const NOTHING = String.raw`(?!\s*(?:nil|null|false|return\b|continue\b|""|\[\]|emptyList))`;
/** The same shapes in Swift and Kotlin, whose exhaustive switches answer for the rest. */
const NATIVE = [
  ["not a bot", new RegExp(String.raw`\brole\s*!=\s*${NATIVE_BOT}(?![^\n]*(?:else\s*\{\s*(?:return|continue)|\)\s*(?:return|continue)|\{\s*(?:return|continue)))[^\n]*`, "g")],
  ["else", new RegExp(String.raw`\brole\s*==\s*${NATIVE_BOT}\s*\?(?![?.])[^\n]*?\s:${NOTHING}[^\n]*`, "g")],
  ["else", new RegExp(String.raw`\bif\s*\(?\s*(?:\w+[.?!]+)*role\s*==\s*${NATIVE_BOT}\s*\)?\s*(?:\{[^{}]*\}|[^\n{]*?)\s*else\b(?!\s+if\b)${NOTHING}[^\n]*`, "g")],
  ["default", /\brole\s*:\s*(?:Message\.)?Role\s*=\s*(?:(?:Message\.)?Role)?\.(?:user|USER)\b|\?\?\s*(?:(?:Message\.)?Role)?\.user\b/g],
  ["else", new RegExp(String.raw`\bguard\s+(?:\w+[.?!]+)*role\s*==\s*${NATIVE_BOT}\s+else\s*\{\s*return\s+(?!nil\b|\[\])`, "g")],
];
const NATIVE_SWITCH = /\b(?:switch\s+(?:\w+[.?!]+)*role\b|when\s*\(\s*(?:\w+[.?!]+)*role\s*\))\s*\{/g;

function scanNative(raw) {
  const text = raw.replace(NATIVE_COMMENTS, (comment) => comment.replace(/[^\n]/g, " "));
  const found = [];
  const report = (index, form, code) => found.push({ line: text.slice(0, index).split("\n").length, form, code: code.replace(/\s+/g, " ").trim().slice(0, 160) });
  for (const [form, shape] of NATIVE) for (const match of text.matchAll(shape)) report(match.index, form, match[0]);
  for (const match of text.matchAll(NATIVE_SWITCH)) {
    let depth = 1;
    let end = match.index + match[0].length;
    while (end < text.length && depth > 0) { if (text[end] === "{") depth += 1; else if (text[end] === "}") depth -= 1; end += 1; }
    const body = text.slice(match.index, end);
    if (/\.bot\b|\bBOT\b/.test(body) && /\bdefault\s*:|\belse\s*->/.test(body) && !/\.outside\b|\bOUTSIDE\b/.test(body)) report(match.index, "default", body);
  }
  return found;
}

/** SQL in any file, and the languages with no parser here. */
const SQL = /\brole\s*(?:!=|<>|(?:is\s+)?not(?:\s+in)?)\s*\(?\s*'(?:bot|assistant)'\s*\)?(?!\s*,)|\brole\s*=\s*'bot'\s+then\b[^;]*?\belse\b|\brole\s+text\b[^,]*\bdefault\s+'user'/gi;
const PLAIN = /\brole\b["'\])]*\s*(?:!=|==)=?\s*["']bot["']/g;

/** Every place of one file that gives "not a bot's" one answer. */
export function scanMessageRoles(path, text) {
  if (!/role/i.test(text)) return [];
  const found = [];
  for (const match of text.matchAll(SQL)) found.push({ line: text.slice(0, match.index).split("\n").length, form: "sql", code: match[0].replace(/\s+/g, " ").slice(0, 160) });
  if (/\.(?:[cm]?[jt]s|[jt]sx)$/.test(path)) return /["'`](?:bot|assistant|agent|user)["'`]|\bbot:/.test(text) ? [...found, ...scanScript(path, text)] : found;
  if (/\.(?:swift|kts?|java)$/.test(path)) return [...found, ...scanNative(text)];
  if (/\.(?:py|html|sh|m|rb|go|rs)$/.test(path)) for (const match of text.matchAll(PLAIN)) found.push({ line: text.slice(0, match.index).split("\n").length, form: "plain", code: match[0] });
  return found;
}
