// Each key is a public action. Values are existing handlers and persisted access keys.
export const commandGroups = [
    ['aether', 'Check Aether’s connection, stats and support links', {
        info: 'botinfo', ping: 'ping', uptime: 'uptime', stats: 'stats', support: 'support', credits: 'credits',
    }],
    ['lookup', 'Look up a Discord member or server', { user: 'userinfo', avatar: 'avatar', server: 'serverinfo' }],
    ['giveaway', 'Run giveaways in your server', { create: 'gcreate', end: 'gend', reroll: 'greroll', delete: 'gdelete' }],
    ['wallet', 'Manage your server currency', { balance: 'balance', deposit: 'deposit', withdraw: 'withdraw', pay: 'pay' }],
    ['earn', 'Collect rewards and take jobs in the server economy', {
        daily: 'daily', work: 'work', fish: 'fish', mine: 'mine', gig: 'slut', beg: 'beg',
    }],
    ['risk', 'Play games of chance with server currency', { gamble: 'gamble', crime: 'crime', rob: 'rob' }],
    ['market', 'Browse the shop, buy items and check your inventory', { browse: 'shop', buy: 'buy', inventory: 'inventory' }],
];

const oldNames = new Map();
const newNames = new Map();
for (const [group, , actions] of commandGroups) {
    for (const [action, original] of Object.entries(actions)) {
        oldNames.set(group + ' ' + action, original);
        newNames.set(original, group + ' ' + action);
    }
}

export const previousCommand = path => oldNames.get(path);
export const currentCommand = name => newNames.get(name) || name;

// Keep the original option parser, prefix-only handlers, and slash-only rules.
export function resolveGroupedPrefix(commands, name, args) {
    const path = currentCommand(name);
    const [parent, legacyAction] = path.split(' ');
    const root = commands.get(parent);
    if (!root?.actions) return { command: root, args };
    const action = legacyAction || args[0]?.toLowerCase();
    const command = root.actions.get(action);
    return {
        command, root, accessKey: parent + ' ' + action,
        args: legacyAction ? args : args.slice(1),
    };
}
