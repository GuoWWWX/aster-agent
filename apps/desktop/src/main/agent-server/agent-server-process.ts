import { ModelAdapterRegistry } from "../model/model-adapter-registry.js";
import { launchCommand, type CommandHandle } from "../tools/command-launcher.js";
import { encodeFailure, type ToHost, type ToServer, type TurnPayload } from "./messages.js";

const models = new ModelAdapterRegistry();
const turns = new Map<number, AbortController>();
const commands = new Map<number, CommandHandle>();
const stoppingCommands = new Map<number, Promise<void>>();
const tokenRequests = new Map<number, { id: number; resolve: (value: string | null) => void }>();
let tokenSequence = 0;
let stopping = false;

function emit(message: ToHost): void {
  if (process.connected && !stopping) process.send?.(message);
}

async function getToken(id: number, signal: AbortSignal): Promise<string> {
  signal.throwIfAborted();
  const request = ++tokenSequence;
  const pending = Promise.withResolvers<string | null>();
  tokenRequests.set(request, { id, resolve: pending.resolve });
  const abort = () => pending.reject(signal.reason);
  signal.addEventListener("abort", abort, { once: true });
  try {
    emit({ type: "token", id, request });
    const token = await pending.promise;
    if (token === null) throw new Error("Model authorization failed");
    return token;
  } finally {
    tokenRequests.delete(request);
    signal.removeEventListener("abort", abort);
  }
}

async function turn(id: number, payload: TurnPayload): Promise<void> {
  const controller = new AbortController();
  turns.set(id, controller);
  try {
    const { auth, configuration, ...input } = payload;
    const result = await models.completeTurn({
      ...input,
      configuration: {
        ...configuration,
        ...(auth === "api-key" ? { authentication: { type: auth } } : {}),
        ...(auth === "chatgpt-plan" ? {
          authentication: { type: auth, getAccessToken: () => getToken(id, controller.signal) },
        } : {}),
      },
      signal: controller.signal,
      onFirstToken: latency => emit({ type: "first", id, latency }),
      onTextDelta: text => emit({ type: "text", id, text }),
      onReasoningDelta: event => emit({ type: "reasoning", id, event }),
    });
    emit({ type: "result", id, result });
  } catch (error) {
    emit({ type: "error", id, error: encodeFailure(error) });
  } finally {
    turns.delete(id);
  }
}

function onMessage(message: ToServer): void {
  if (stopping) return;
  if (message.type === "shutdown") { void shutdown(); return; }
  const { id } = message;
  switch (message.type) {
    case "turn":
      void turn(id, message.payload);
      break;
    case "token": {
      const pending = tokenRequests.get(message.request);
      if (pending?.id === id) pending.resolve(message.token);
      break;
    }
    case "cancel": {
      turns.get(id)?.abort();
      const command = commands.get(id);
      if (command && !stoppingCommands.has(id)) {
        const completion = command.stop();
        stoppingCommands.set(id, completion);
        // The close event and process-tree cleanup can arrive in either order.
        void completion.catch(() => {});
      }
      break;
    }
    case "command": {
      try {
        const command = launchCommand(message.launch, {
          output: (stream, chunk) => new Promise<void>((resolve, reject) => {
            if (!process.connected || !process.send) { reject(new Error("Host disconnected")); return; }
            const output: ToHost = { type: "output", id, stream, chunk };
            process.send(output, (error: Error | null) => error ? reject(error) : resolve());
          }),
          failed: error => emit({ type: "error", id, error: encodeFailure(error) }),
          closed: code => {
            commands.delete(id);
            const stopped = stoppingCommands.get(id);
            stoppingCommands.delete(id);
            if (!stopped) emit({ type: "closed", id, code });
            else void stopped.then(
              () => emit({ type: "closed", id, code }),
              error => emit({ type: "error", id, error: encodeFailure(error) }),
            );
          },
        });
        commands.set(id, command);
        if (command.pid !== undefined) emit({ type: "started", id, pid: command.pid });
      } catch (error) {
        emit({ type: "error", id, error: encodeFailure(error) });
      }
      break;
    }
  }
}

async function shutdown(): Promise<void> {
  if (stopping) return;
  stopping = true;
  for (const controller of turns.values()) controller.abort();
  models.dispose();
  await Promise.allSettled([...commands].map(([id, command]) => stoppingCommands.get(id) ?? command.stop()));
  if (process.connected) process.disconnect?.();
  process.exit(0);
}

if (!process.send) throw new Error("Agent server requires a private parent channel");
process.on("disconnect", () => { void shutdown(); });
process.on("message", onMessage);
emit({ type: "ready" });
