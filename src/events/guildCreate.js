import { Events } from 'discord.js';
import { announceInstallation } from '../services/installWelcome.js';
import { logger } from '../utils/logger.js';
import { getGuildConfig, setGuildConfig } from '../services/config/guildConfig.js';

export default {
  name: Events.GuildCreate,
  async execute(guild, client) {
    try {
      logger.info('Bot joined guild', {
        event: 'guild.create',
        guildId: guild.id,
        guildName: guild.name,
        memberCount: guild.memberCount,
      });

      const config = await getGuildConfig(client, guild.id);
      await setGuildConfig(client, guild.id, config);
    } catch (error) {
      logger.error(`Error initializing guild ${guild?.id} on join:`, error);
    }
    try { await announceInstallation(guild, client); }
    catch (error) { logger.warn('Could not post Aether installation welcome', { guildId: guild?.id, code: error?.code }); }
  },
};
