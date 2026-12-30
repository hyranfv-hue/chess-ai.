
const { Client, GatewayIntentBits, SlashCommandBuilder, EmbedBuilder } = require("discord.js");
const { Chess } = require("chess.js");
const { spawn } = require("child_process");
const readline = require("readline");

const client = new Client({
  intents: [GatewayIntentBits.Guilds]
});

const TOKEN = process.env.DISCORD_TOKEN;
const STOCKFISH_PATH = process.env.STOCKFISH_PATH || "/usr/games/stockfish";

let engine;
let busy = false;
let waiters = [];

function waitForLine(predicate, timeout = 15000) {
  return new Promise((resolve, reject) => {
    const waiter = {
      predicate,
      resolve: line => {
        clearTimeout(timer);
        resolve(line);
      }
    };

    const timer = setTimeout(() => {
      waiters = waiters.filter(w => w !== waiter);
      reject(new Error("O Stockfish demorou para responder."));
    }, timeout);

    waiters.push(waiter);
  });
}

function startEngine() {
  return new Promise((resolve, reject) => {
    engine = spawn(STOCKFISH_PATH, [], { stdio: ["pipe", "pipe", "pipe"] });

    const output = readline.createInterface({
      input: engine.stdout
    });

    output.on("line", line => {
      console.log("[Stockfish]", line);

      const index = waiters.findIndex(w => w.predicate(line));
      if (index !== -1) {
        const waiter = waiters.splice(index, 1)[0];
        waiter.resolve(line);
      }
    });

    engine.on("error", reject);

    engine.on("exit", () => {
      console.error("Stockfish foi encerrado.");
    });

    engine.stdin.write("uci\n");

    waitForLine(line => line === "uciok")
      .then(() => {
        engine.stdin.write("isready\n");
        return waitForLine(line => line === "readyok");
      })
      .then(() => {
        console.log("Stockfish pronto!");
        resolve();
      })
      .catch(reject);
  });
}

async function analyzeFen(fen) {
  if (busy) throw new Error("O motor está ocupado. Tente novamente em alguns segundos.");

  busy = true;

  try {
    const chess = new Chess(fen);

    if (chess.isGameOver()) {
      throw new Error("Essa posição já representa o fim da partida.");
    }

    engine.stdin.write(`position fen ${fen}\n`);
    engine.stdin.write("go depth 15\n");

    const result = await waitForLine(line => line.startsWith("bestmove "), 30000);
    const uci = result.split(" ")[1];

    if (!uci || uci === "(none)" || uci === "0000") {
      throw new Error("Não foi encontrada uma jogada válida.");
    }

    const from = uci.slice(0, 2);
    const to = uci.slice(2, 4);
    const promotion = uci[4];

    const piece = chess.get(from);
    const move = chess.move({
      from,
      to,
      promotion
    });

    if (!move || !piece) {
      throw new Error("Não foi possível interpretar a jogada.");
    }

    const names = {
      p: "Peão",
      n: "Cavalo",
      b: "Bispo",
      r: "Torre",
      q: "Rainha",
      k: "Rei"
    };

    return {
      piece: names[piece.type],
      color: piece.color === "w" ? "Brancas" : "Pretas",
      from,
      to,
      notation: move.san
    };
  } finally {
    busy = false;
  }
}

client.once("ready", async () => {
  console.log(`Bot conectado: ${client.user.tag}`);

  try {
    await startEngine();

    const command = new SlashCommandBuilder()
      .setName("analisar")
      .setDescription("Encontra a melhor jogada de uma posição de xadrez")
      .addStringOption(option =>
        option
          .setName("fen")
          .setDescription("Cole o FEN completo da posição")
          .setRequired(true)
      );

    await client.application.commands.set([command]);
    console.log("Comando /analisar registrado!");
  } catch (error) {
    console.error("Erro ao iniciar:", error);
  }
});

client.on("interactionCreate", async interaction => {
  if (!interaction.isChatInputCommand()) return;
  if (interaction.commandName !== "analisar") return;

  await interaction.deferReply();

  try {
    const fen = interaction.options.getString("fen");
    const result = await analyzeFen(fen);

    const embed = new EmbedBuilder()
      .setColor(0x8B4513)
      .setTitle("♟️ Chess AI — Análise")
      .setDescription("Melhor jogada encontrada pelo Stockfish.")
      .addFields(
        { name: "Peça", value: result.piece, inline: true },
        { name: "Cor", value: result.color, inline: true },
        { name: "Origem", value: result.from, inline: true },
        { name: "Destino", value: result.to, inline: true },
        { name: "Notação", value: result.notation, inline: true }
      )
      .setFooter({ text: "Motor de análise: Stockfish" });

    await interaction.editReply({ embeds: [embed] });
  } catch (error) {
    await interaction.editReply({
      content: `❌ ${error.message}`
    });
  }
});

if (!TOKEN) {
  throw new Error("Configure a variável DISCORD_TOKEN.");
}

client.login(TOKEN);
