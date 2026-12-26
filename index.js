const major = parseInt(process.versions.node.split('.')[0], 10);
if (major < 18) {
  console.error(`❌ نسخة Node الحالية ${process.versions.node} قديمة. غيّرها إلى 18 أو أحدث من إعدادات الاستضافة (Startup / Node version).`);
  process.exit(1);
}
require('./src/brand').applyBrand();
const { Client, GatewayIntentBits, Partials, Events, ActivityType } = require('discord.js');
const config = require('./config');
const settings = require('./src/settings');
const registry = require('./src/registry');
const logger = require('./src/logger');
const { startDashboard } = require('./src/dashboard');

if (!config.token || config.token.includes('ضع')) {
  console.error('❌ حط توكن البوت في ملف config.js');
  process.exit(1);
}
if (!config.clientId || config.clientId.includes('ضع')) {
  console.error('❌ حط آيدي البوت (clientId) في ملف config.js');
  process.exit(1);
}

const client = new Client({
  intents: [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildMembers,
    GatewayIntentBits.GuildModeration,
    GatewayIntentBits.GuildExpressions,
    GatewayIntentBits.GuildInvites,
    GatewayIntentBits.GuildVoiceStates,
    GatewayIntentBits.GuildMessages,
    GatewayIntentBits.GuildMessageReactions,
    GatewayIntentBits.MessageContent,
    GatewayIntentBits.DirectMessages,
  ],
  partials: [Partials.Message, Partials.Channel, Partials.Reaction, Partials.GuildMember, Partials.User],
  allowedMentions: { parse: ['users', 'roles'], repliedUser: false },
});

registry.load(client);

client.once(Events.ClientReady, async (c) => {
  console.log(`✅ تم تشغيل البوت: ${c.user.tag}`);
  c.user.setActivity(settings.status || '-help', { type: ActivityType.Watching });
  await registry.deploy(c);
  await registry.ready(c);
  startDashboard(c);
  console.log('✅ كل الأنظمة جاهزة');
  // جلب الأعضاء في الخلفية بدون حجب بدء البوت (مهم للسيرفرات الكبيرة).
  setImmediate(async () => {
    for (const g of c.guilds.cache.values()) {
      await g.members.fetch().catch((e) => logger.warn('members', g.name, e.message));
    }
    logger.info('members', 'اكتمل جلب الأعضاء في الخلفية');
  });
});

client.on(Events.InteractionCreate, (i) => registry.handleInteraction(i, client));
client.on(Events.MessageCreate, (m) => registry.handleMessage(m, client).catch(logger.catch('message')));
client.on(Events.Error, (e) => logger.error('client', e));

process.on('unhandledRejection', (e) => logger.error('unhandledRejection', e));
process.on('uncaughtException', (e) => logger.error('uncaughtException', e));

client.login(config.token).catch((e) => {
  console.error('❌ فشل تسجيل الدخول — تأكد من التوكن والـ Intents:', e.message);
  process.exit(1);
});
