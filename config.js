// معلومات البوت — يفضل ضبطها كمتغيرات بيئة على الاستضافة، ولا تضع أسراراً حقيقية في ملفات تُشارك أو تُرفع.
module.exports = {
  // Discord Developer Portal > Bot > Reset Token — أو متغير البيئة TOKEN
  token: process.env.TOKEN || process.env.DISCORD_TOKEN || 'ضع_توكن_البوت_هنا',
  // Developer Portal > General Information > Application ID — أو CLIENT_ID
  clientId: process.env.CLIENT_ID || 'ضع_آيدي_البوت_هنا',
};
