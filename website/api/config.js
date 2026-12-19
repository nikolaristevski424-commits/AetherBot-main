import { loginReady, authResponse } from '../lib/auth.js';
import { bridgeReady } from '../lib/bridge.js';
export function publicSupportInvite(raw) {
  if (typeof raw !== 'string') return null;
  try {
    const url = new URL(raw.trim());
    if (url.protocol !== 'https:' || url.username || url.password || url.port) return null;
    const path = url.hostname === 'discord.gg' ? /^\/[A-Za-z0-9-]+\/?$/ : /^\/invite\/[A-Za-z0-9-]+\/?$/;
    return ['discord.gg','discord.com','discordapp.com'].includes(url.hostname) && path.test(url.pathname) ? url.href : null;
  } catch { return null; }
}
export default function handler(req, res) {
  if (req.method !== 'GET') return authResponse(res, 405, { error: 'Method not allowed' });
  const id = /^[0-9]{17,20}$/.test(process.env.AETHER_DISCORD_CLIENT_ID || '') ? process.env.AETHER_DISCORD_CLIENT_ID : null;
  return authResponse(res, 200, {
    brand: 'Aether', oauthConfigured: loginReady(), bridgeConfigured: bridgeReady(),
    inviteUrl: id ? `https://discord.com/oauth2/authorize?client_id=${id}&scope=bot%20applications.commands` : null,
    supportUrl: publicSupportInvite(process.env.AETHER_SUPPORT_SERVER_URL || process.env.SUPPORT_SERVER_URL),
    signInUrl: loginReady() ? '/api/auth/login' : null,
    cadMode: 'Website console linked to the persistent Aether bot',
  });
}
