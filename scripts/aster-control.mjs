import { readFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import { controlEvents, createControlClient } from "./aster-control-client.mjs";

export { controlEvents };

const commands = {
  projects: "projects.list",
  list: "conversations.list",
  create: "conversations.create",
  read: "conversations.read",
  send: "messages.send",
  cancel: "runs.cancel",
  open: "conversations.open",
  "configure-model": "models.configure",
  models: "models.status",
  questions: "user_questions.list",
  answer: "user_questions.answer",
  approve: "approvals.resolve",
  programs: "background_commands.list",
  "program-output": "background_commands.read",
  "stop-program": "background_commands.stop",
  permission: "conversations.set_permission",
  rename: "conversations.rename",
  archive: "conversations.archive",
  "team-chat-send": "team_chat.post",
  "team-chat-read": "team_chat.read",
  "team-chat-members": "team_chat.members",
  "team-chat-pause": "team_chat.pause",
  "computer-status": "computer_control.status",
  "computer-start": "computer_control.start",
  "computer-stop": "computer_control.stop",
};

async function waitForVerifiedRun(events, conversationId, submission, out) {
  let runId = submission.kind === "started" ? submission.runId : undefined;
  for (let frame = await events.next(); !frame.done; frame = await events.next()) {
    const { data } = frame.value;
    if (data.conversationId !== conversationId) continue;
    if (submission.kind === "pending" && data.type === "pending_messages.updated") {
      runId = data.consumedMessages?.find((message) => message.id === submission.pendingMessage.id)?.runId ?? runId;
    }
    out(data);
    if (data.type === "run.finished" && data.runId === runId) return { runId, status: data.status };
  }
  throw new Error("Event stream closed before Run finished; use read to recover the latest result.");
}

async function verifyConversation(request, events, input, out, open, signal) {
  const conversation = await request("conversations.create", input, { signal });
  if (typeof conversation.id !== "string") throw new Error("Creation did not return a conversation ID.");
  const conversationId = conversation.id;
  out({ type: "verification.created", conversationId });
  let creationObserved = false;
  for (let frame = await events.next(); !frame.done; frame = await events.next()) {
    const { data } = frame.value;
    if (data.type === "conversation.updated" && data.conversation?.id === conversationId) {
      creationObserved = true;
      break;
    }
  }
  if (!creationObserved) throw new Error("Created conversation was not broadcast to observers.");
  if (open) await request("conversations.open", { conversationId }, { signal });
  const prompts = [
    "这是一条后台接口验收消息。请仅回复 ASTER_CONTROL_ROUND_1，不调用任何工具。",
    "这是同一对话的第二轮验收。请仅回复 ASTER_CONTROL_ROUND_2，不调用任何工具。",
  ];
  const runIds = [];
  for (const [index, content] of prompts.entries()) {
    const submission = await request("messages.send", { conversationId, content, deliveryMode: "queue" }, { signal });
    const observed = new Set();
    const finished = await waitForVerifiedRun(events, conversationId, submission, (event) => {
      observed.add(event.type);
      out(event);
    });
    runIds.push(finished.runId);
    if (finished.status !== "completed") {
      out({ type: "verification.finished", ok: false, conversationId, runIds, failedRound: index + 1, status: finished.status });
      return 1;
    }
    if (!observed.has("run.started") || !observed.has("assistant.delta")) {
      throw new Error("Run completed without its start and streaming response being observed.");
    }
  }
  const history = await request("conversations.read", { conversationId }, { signal });
  const messages = history.items?.filter((item) => item.kind === "message") ?? [];
  const userMessages = messages.filter((item) => item.role === "user");
  const assistantMessages = messages.filter((item) => item.role === "assistant" && item.content?.trim());
  if (
    userMessages.length !== 2 ||
    assistantMessages.length !== 2 ||
    !prompts.every((content, index) => userMessages[index]?.content === content)
  ) {
    throw new Error("Saved history does not contain both submitted messages and completed responses; use read to inspect it.");
  }
  out({
    type: "verification.finished",
    ok: true,
    conversationId,
    runIds,
    rounds: 2,
    userMessages: userMessages.length,
    assistantMessages: assistantMessages.length,
  });
  return 0;
}

export async function runControl(argv, { out = (value) => console.log(JSON.stringify(value)), fetchControl = fetch } = {}) {
  const args = [...argv];
  const connectionIndex = args.indexOf("--connection");
  const connectionPath = connectionIndex < 0 ? undefined : args.splice(connectionIndex, 2)[1];
  const waitIndex = args.indexOf("--wait");
  const wait = waitIndex >= 0;
  if (wait) args.splice(waitIndex, 1);
  const openIndex = args.indexOf("--open");
  const open = openIndex >= 0;
  if (open) args.splice(openIndex, 1);
  const [name, json = "{}"] = args;
  if (
    (connectionIndex >= 0 && !connectionPath) ||
    (name !== "watch" && name !== "verify" && commands[name] === undefined) ||
    args.length > 2 ||
    (wait && name !== "send") ||
    (open && name !== "verify")
  ) {
    throw new Error(
      `Usage: pnpm control [--connection <local-control.json>] ${Object.keys(commands).join("|")}|watch|verify [JSON] [--wait] [--open]`,
    );
  }

  const client = createControlClient({ connectionPath, fetchControl });
  await client.connect();
  const input = JSON.parse(json.startsWith("@") ? await readFile(json.slice(1), "utf8") : json);

  if (wait) {
    const result = await client.sendAndWait(input, {
      onSubmission: out,
      onEvent: (event) => out(event),
    });
    return result.status === "completed" ? 0 : 1;
  }

  if (name === "watch" || name === "verify") {
    const abort = new AbortController();
    const timer = name === "verify"
      ? setTimeout(() => abort.abort(new Error("Timed out waiting for Run; use read or watch to inspect it.")), 120_000)
      : undefined;
    let events;
    try {
      const subscription = await client.subscribe({ signal: abort.signal });
      events = subscription.events;
      if (name === "watch") {
        out(subscription.ready);
        for await (const event of events) out(event);
        return 0;
      }
      return await verifyConversation(client.request, events, input, out, open, abort.signal);
    } finally {
      clearTimeout(timer);
      try {
        await events?.return();
      } finally {
        abort.abort();
      }
    }
  }

  const result = await client.request(commands[name], input);
  out(result);
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  runControl(process.argv.slice(2)).then((code) => {
    process.exitCode = code;
  }).catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
