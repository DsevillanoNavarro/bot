require("dotenv").config();
const { Client, GatewayIntentBits, ChannelType } = require("discord.js");
const axios = require("axios");
const fs = require("fs");
const express = require("express");
const bodyParser = require("body-parser");

const client = new Client({
  intents: [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildMessages,
    GatewayIntentBits.MessageContent,
    GatewayIntentBits.DirectMessages
  ]
});

// CONFIGURACIÓN DESDE .ENV
const PTERO_CONFIG = {
  host: process.env.PTERO_HOST,
  apiKey: process.env.PTERO_API_KEY,
  serverId: process.env.PTERO_SERVER_ID
};

const KOFI_VERIFICATION_TOKEN = process.env.KOFI_TOKEN;

const PRODUCT_TO_COMMAND = {
  "CODE_SEVISITO_X1": { crate: "sevisito", amount: 1 },
  "CODE_SEVISITO_X5": { crate: "sevisito", amount: 5 },
  "CODE_SEVISITO_PREMIUM_X1": { crate: "sevisito_premium", amount: 1 },
  "CODE_SEVISITO_PREMIUM_X5": { crate: "sevisito_premium", amount: 5 },
  "CODE_SEVI_MINI_X1": { crate: "sevi_mini", amount: 1 },
  "CODE_SEVI_MINI_X5": { crate: "sevi_mini", amount: 5 },
  "CODE_KING_X1": { crate: "king_sevisito", amount: 1 },
  "CODE_KING_X5": { crate: "king_sevisito", amount: 5 },
  "CODE_SKINS_MULTI_X1": { crate: "skins_multiverso", amount: 1 },
  "CODE_SKINS_MULTI_X5": { crate: "skins_multiverso", amount: 5 },
  "CODE_POKEMON_X1": { crate: "pokemon", amount: 1 },
  "CODE_DITTO_X1": { crate: "pokemon", amount: 1 }
};

const pendingUsers = new Map();
let db = { transactions: [] };

if (fs.existsSync("./cooldowns.json")) {
  db = JSON.parse(fs.readFileSync("./cooldowns.json", "utf-8"));
}

async function sendCommand(cmd) {
  try {
    await axios.post(
      `${PTERO_CONFIG.host}/api/client/servers/${PTERO_CONFIG.serverId}/command`,
      { command: cmd },
      {
        headers: {
          Authorization: `Bearer ${PTERO_CONFIG.apiKey}`,
          "Content-Type": "application/json",
          Accept: "application/vnd.pterodactyl.v1+json"
        }
      }
    );
    console.log("✔ Comando ejecutado:", cmd);
  } catch (err) {
    console.error("❌ Error ejecutando comando:", cmd);
  }
}

const app = express();
app.use(bodyParser.json());

app.post("/kofi-webhook", async (req, res) => {
  const data = req.body;
  if (data.verification_token !== KOFI_VERIFICATION_TOKEN) return res.status(403).send("Invalid token");
  if (data.type !== "Shop Order") return res.status(200).send("Ignored");
  if (!data.discord_userid) return res.status(400).send("No Discord ID");

  const discordId = data.discord_userid;
  if (db.transactions.includes(data.kofi_transaction_id)) return res.status(200).send("Already processed");

  const items = [];
  for (const item of data.shop_items) {
    const product = PRODUCT_TO_COMMAND[item.direct_link_code];
    if (!product) continue;
    items.push({ crate: product.crate, amount: product.amount * item.quantity });
  }
  if (!items.length) return res.status(400).send("No valid items");

  pendingUsers.set(discordId, { items, koFiName: data.from_name, step: 0 });
  db.transactions.push(data.kofi_transaction_id);
  fs.writeFileSync("./cooldowns.json", JSON.stringify(db, null, 2));
  res.status(200).send("OK");
});

client.on("messageCreate", async message => {
  if (message.author.bot) return;
  const pending = pendingUsers.get(message.author.id);

  if (message.content.toLowerCase() === "!tienda") {
    if (!pending) return message.reply("❌ No tienes compras pendientes.");
    if (pending.step > 0) return message.reply("✅ Ya empezaste el proceso. Revisa tus MD.");
    try {
      await message.author.send(`Hola! Para reclamar tu compra, primero dime tu **nombre de usuario de Ko-fi**.`);
      pending.step = 1;
      message.reply("✅ Te envié un MD para comenzar el proceso.");
    } catch (err) {
      message.reply("❌ No pude enviarte un MD. Revisa tu privacidad.");
    }
    return;
  }

  if (message.channel.type === ChannelType.DM && pending) {
    if (pending.step === 1) {
      const koFiName = message.content.trim();
      if (koFiName.toLowerCase() !== pending.koFiName.toLowerCase()) {
        pendingUsers.delete(message.author.id);
        return message.channel.send("❌ El nombre de Ko-fi no coincide. Compra cancelada.");
      }
      pending.step = 2;
      return message.channel.send("✅ Nombre de Ko-fi verificado. Ahora envíame tu **nick de Minecraft**.");
    }

    if (pending.step === 2) {
      const mcNick = message.content.trim();
      for (const item of pending.items) {
        const cmd = `crate key give ${mcNick} ${item.crate} ${item.amount}`;
        await sendCommand(cmd);
      }
      pendingUsers.delete(message.author.id);
      return message.channel.send("✅ ¡Compra entregada! Disfruta tus crates.");
    }
  }
});

client.on("ready", () => console.log(`Bot listo como ${client.user.tag}`));

client.login(process.env.DISCORD_TOKEN);

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => console.log(`Webhook escuchando en puerto ${PORT}`));