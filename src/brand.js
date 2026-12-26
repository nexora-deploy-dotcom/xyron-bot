// هوية موحّدة لكل إمبدات البوت: لون البراند الافتراضي + فوتر موقّع بالشعار.
const { EmbedBuilder } = require('discord.js');
const BRAND = 0x8E2B2B;
const ICON = 'https://xyron-bot.pages.dev/icons/apple-touch-icon.png';
function applyBrand() {
  const orig = EmbedBuilder.prototype.toJSON;
  if (orig.__branded) return;
  const patched = function () {
    try {
      if (!this.data.color) this.setColor(BRAND);
      if (!this.data.footer) this.setFooter({ text: 'Xyron Bot', iconURL: ICON });
    } catch { /* تجاهل */ }
    return orig.call(this);
  };
  patched.__branded = true;
  EmbedBuilder.prototype.toJSON = patched;
}
module.exports = { applyBrand, BRAND, ICON };
