require("dotenv").config();
const { Client, GatewayIntentBits, ChannelType } = require("discord.js");
const axios = require("axios");
const fs = require("fs");
const express = require("express");
const bodyParser = require("body-parser");

// ==========================================
// CONFIGURACIÓN DE PRODUCTOS (Direct Link Codes)
// ==========================================
const PRODUCT_TO_COMMAND = {
  // Reemplaza los códigos de ejemplo por tus "Direct Link Codes" de Ko-fi
  "eb95acc374": "crate key give {player} sevimini 1",
  "29beca4d2f": "crate key give {player} sevimini  5",
  "3f17595110": "crate key give {player} sevisito 1",
  "22f12e7e0d": "crate key give {player} sevisito 5",
  "963e4249f1": "crate key give {player} sevisitopremium 1",
  
  "3e5ad5fe19": "crate key give {player} sevisito_premium 5",
  "e06659a11e": "crate key give {player} skins 1",
  "7a07fae0b8": "crate key give {player} skins 5",
  "fab12c4192": "crate key give {player} king_sevisito 1",
  "0e47adbde5": "crate key give {player} king_sevisito 5",
  "36bbb5ccb0": "pokegiveother {player} ditto min_perfect_ivs=6 ",
};

// ==========================================
// INICIALIZACIÓN
// ==========================================
const client = new Client({
  intents: [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildMessages,
    GatewayIntentBits.MessageContent,
    GatewayIntentBits.DirectMessages
  ]
});

const PTERO_CONFIG = {
  host: process.env.PTERO_HOST,
  apiKey: process.env.PTERO_API_KEY,
  serverId: process.env.PTERO_SERVER_ID
};

const KOFI_VERIFICATION_TOKEN = process.env.KOFI_TOKEN;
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
    console.log("✔ Consola MC:", cmd);
  } catch (err) {
    console.error("❌ Error Pterodactyl:", err.message);
  }
}

// ==========================================
// WEBHOOK HANDLER
// ==========================================
const app = express();
app.use(bodyParser.json());

app.post("/kofi-webhook", async (req, res) => {
  const data = req.body;

  // 1. Verificación de seguridad
  if (data.verification_token !== KOFI_VERIFICATION_TOKEN) return res.status(403).send("Invalid token");
  if (data.type !== "Shop Order") return res.status(200).send("Ignored type");
  if (!data.discord_userid) return res.status(400).send("No Discord ID provided");

  // 2. Evitar duplicados
  if (db.transactions.includes(data.kofi_transaction_id)) return res.status(200).send("Already processed");

  // 3. Procesar SHOP_ITEMS (Múltiples items y cantidades)
  const commandsToRun = [];
  
  if (data.shop_items && Array.isArray(data.shop_items)) {
    data.shop_items.forEach(item => {
      const cmdTemplate = PRODUCT_TO_COMMAND[item.direct_link_code];
      if (cmdTemplate) {
        // Multiplicar por la cantidad (quantity)
        for (let i = 0; i < item.quantity; i++) {
          commandsToRun.push(cmdTemplate);
        }
      } else {
        console.log(`⚠️ Item no configurado. Code: ${item.direct_link_code}`);
      }
    });
  }

  if (commandsToRun.length === 0) return res.status(400).send("No valid products found");

  // 4. Guardar en memoria temporal
  pendingUsers.set(data.discord_userid, { 
    commands: commandsToRun, 
    koFiName: data.from_name, 
    step: 0 
  });

  // 5. Guardar ID de transacción para no repetir
  db.transactions.push(data.kofi_transaction_id);
  fs.writeFileSync("./cooldowns.json", JSON.stringify(db, null, 2));

  console.log(`✅ Compra recibida de ${data.from_name} (${commandsToRun.length} comandos pendientes)`);
  res.status(200).send("OK");
});

// ==========================================
// LÓGICA DISCORD
// ==========================================
client.on("messageCreate", async message => {
  if (message.author.bot) return;

  const discordId = message.author.id;
  const pending = pendingUsers.get(discordId);

  // Comando inicial en el servidor
  if (message.content.toLowerCase() === "!tienda") {
    if (!pending) return message.reply("❌ No tienes compras pendientes con este usuario de Discord.");
    if (pending.step > 0) return message.reply("⚠️ Ya tienes un proceso abierto en tus mensajes directos.");

    try {
      await message.author.send(`👋 ¡Hola! He detectado tu compra. Para verificarla, escribe el **Nombre de Ko-fi** que usaste al pagar.`);
      pending.step = 1;
      message.reply("✅ Te he enviado un mensaje privado para completar la entrega.");
    } catch (e) {
      message.reply("❌ No puedo enviarte MD. Por favor, habilita los mensajes privados en este servidor.");
    }
    return;
  }

  // Interacción por MD
  if (message.channel.type === ChannelType.DM && pending) {
    
    // PASO 1: Validar Nombre
    if (pending.step === 1) {
      if (message.content.trim().toLowerCase() === pending.koFiName.toLowerCase()) {
        pending.step = 2;
        return message.channel.send("✅ ¡Nombre correcto! Ahora escribe tu **Nick de Minecraft** para recibir los premios.");
      } else {
        return message.channel.send("❌ El nombre no coincide con nuestros registros. Inténtalo de nuevo.");
      }
    }

    // PASO 2: Ejecutar comandos
    if (pending.step === 2) {
      const mcNick = message.content.trim();
      if (mcNick.includes(" ")) return message.channel.send("❌ El nick no puede contener espacios.");

      message.channel.send(`🚀 Entregando ${pending.commands.length} productos a **${mcNick}**...`);

      for (const cmdTemplate of pending.commands) {
        const finalCmd = cmdTemplate.replace(/{player}/g, mcNick);
        await sendCommand(finalCmd);
      }

      pendingUsers.delete(discordId);
      return message.channel.send("✅ **¡Entrega completada!** Ya puedes revisar tu inventario en el servidor.");
    }
  }
});

client.on("ready", () => console.log(`Bot encendido: ${client.user.tag}`));
client.login(process.env.DISCORD_TOKEN);

app.listen(process.env.PORT || 3000, () => console.log("Webhook activo y escuchando..."));