import {
  ActionRowBuilder, ButtonBuilder, ButtonStyle, Client, Events, GatewayIntentBits, MessageFlags,
} from "discord.js";
import type { ApproverChannel, checkDecision, Decision } from "../src/index.js";
import { formatRequest } from "./format.js";

/** Discord's limit for one message. */
const MAX_LENGTH = 2000;

export interface CardHandle {
  /** Removes the buttons and shows the outcome. */
  retire(text: string): Promise<void>;
}

export interface Press {
  requestId: string;
  verdict: "approve" | "deny";
  /** As Discord authenticated it. */
  userId: string;
  /** Visible only to the person who pressed. */
  answer(text: string): Promise<void>;
}

export interface DiscordPort {
  post(card: { requestId: string; text: string }): Promise<CardHandle>;
  onPress(handler: (press: Press) => void): void;
}

/** `check` is the core's `checkDecision`. It decides whether a press counts; this adapter does not. */
export function discordChannel(port: DiscordPort, check: typeof checkDecision): ApproverChannel {
  const open = new Map<string, (press: Press) => void>();
  port.onPress((press) => {
    const handle = open.get(press.requestId);
    if (handle) handle(press);
    else answer(press, "This request is no longer open.");
  });

  return {
    async ask(request, signal) {
      const text = `\`\`\`\n${formatRequest(request)}\n\`\`\``; // in a code block, so that Discord formats nothing
      if (text.length > MAX_LENGTH) throw new Error("the request is too long for one Discord message");
      if (signal.aborted) throw new Error("the request is no longer open");

      let outcome = "Closed without an answer.";
      let onAbort = () => {};
      const decided = new Promise<Decision>((resolve, reject) => {
        onAbort = () => reject(new Error("the request is no longer open"));
        signal.addEventListener("abort", onAbort, { once: true });
        open.set(request.id, (press) => {
          const { requestId, verdict, userId: approverId } = press;
          const decision = { requestId, approverId, verdict };
          try {
            const result = check(request, decision);
            if (!result.ok && result.reason === "wrong_approver") {
              answer(press, "This request is not for you.");
              return;
            }
          } catch (error) {
            open.delete(request.id);
            answer(press, "The answer could not be checked. Nothing was approved.");
            reject(error);
            return;
          }
          open.delete(request.id);
          outcome = `Answered by ${approverId}: ${verdict}.`;
          answer(press, `Your answer: ${verdict}.`);
          resolve(decision);
        });
      });

      // A press can arrive before `post` has returned, so the two are independent.
      const posted = Promise.resolve(port.post({ requestId: request.id, text }));
      try {
        return await Promise.race([decided, posted.then(() => decided)]);
      } finally {
        open.delete(request.id);
        signal.removeEventListener("abort", onAbort);
        posted.then((card) => card.retire(outcome)).catch(logFailure);
      }
    },
  };
}

function answer(press: Press, text: string): void {
  press.answer(text).catch(logFailure);
}

function logFailure(error: unknown): void {
  console.error(`Discord: ${error instanceof Error ? error.message : "unknown error"}`);
}

/** Binding to discord.js, without decisions of its own. */
export function discordPort(client: Client, channelId: string): DiscordPort {
  const allowedMentions = { parse: [] };
  return {
    async post({ requestId, text }) {
      const channel = await client.channels.fetch(channelId);
      if (!channel?.isSendable()) throw new Error("cannot write to the channel in DISCORD_CHANNEL_ID");
      const button = (verdict: Press["verdict"], label: string, style: ButtonStyle) =>
        new ButtonBuilder().setCustomId(`ag:${verdict}:${requestId}`).setLabel(label).setStyle(style);
      const row = new ActionRowBuilder<ButtonBuilder>().addComponents(
        button("approve", "Approve", ButtonStyle.Success),
        button("deny", "Deny", ButtonStyle.Danger),
      );
      const message = await channel.send({ content: text, components: [row], allowedMentions });
      return {
        // The request stays readable; the outcome goes into an embed below it.
        async retire(outcome) {
          await message.edit({ components: [], embeds: [{ description: outcome }], allowedMentions });
        },
      };
    },
    onPress(handler) {
      client.on(Events.InteractionCreate, (interaction) => {
        if (!interaction.isButton()) return;
        const match = /^ag:(approve|deny):(.+)$/.exec(interaction.customId);
        if (!match) return;
        handler({
          verdict: match[1] as Press["verdict"],
          requestId: match[2]!,
          userId: interaction.user.id,
          async answer(text) {
            await interaction.reply({ content: text, flags: MessageFlags.Ephemeral, allowedMentions });
          },
        });
      });
    },
  };
}

export interface DiscordSettings {
  token: string;
  channelId: string;
  approvers: string[];
}

/** The error names what is missing and shows no value. */
export function discordSettings(env: Record<string, string | undefined>): DiscordSettings {
  const names = ["DISCORD_BOT_TOKEN", "DISCORD_CHANNEL_ID", "DISCORD_APPROVER_IDS"] as const;
  const [token, channelId, ids] = names.map((name) => env[name]?.trim() ?? "") as [string, string, string];
  const approvers = ids.split(",").map((id) => id.trim()).filter(Boolean);
  const empty = [!token, !channelId, approvers.length === 0];
  if (empty.includes(true)) {
    const missing = names.filter((_, i) => empty[i]).join(", ");
    throw new Error(`not set: ${missing}. Fill in .env and use \`npm run demo:discord\`, which loads it`);
  }
  return { token, channelId, approvers };
}

export async function connectDiscord(token: string): Promise<Client> {
  const client = new Client({ intents: [GatewayIntentBits.Guilds] });
  client.on(Events.Error, logFailure);
  const ready = new Promise((resolve) => client.once(Events.ClientReady, resolve));
  await client.login(token);
  await ready;
  return client;
}
