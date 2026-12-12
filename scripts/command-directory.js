import { writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { previousCommand } from '../src/config/commands/commandGroups.js';
import { loadCommands } from '../src/handlers/loaders/commandLoader.js';

const categories = {
    cad: ['ERLC'],
    moderation: ['Moderation', 'Security', 'Logging', 'Verification'],
    community: ['Roblox', 'Giveaway', 'Community', 'JoinToCreate', 'Birthday', 'Leveling', 'Welcome', 'Reaction_roles', 'ServerStats', 'Ticket', 'StaffRecords'],
    economy: ['Economy'],
    music: ['Music'],
    tools: ['Utility', 'Tools', 'Core', 'Fun', 'Search'],
};

// Only public command metadata. No runtime configuration, developer tools or guild data.
export function directory(commands) {
    const result = [];
    for (const command of commands.values()) {
        if (command.category === 'Developer') continue;
        const category = Object.keys(categories).find(key => categories[key].includes(command.category));
        if (!category) throw Error('Uncategorized module ' + command.category);
        const commandData = command.data.toJSON();
        const actions = [];
        function visit(node, path) {
            const children = node.options?.filter(option => option.type <= 2);
            if (children?.length) {
                for (const child of children) visit(child, path + ' ' + child.name);
                return;
            }
            const alias = previousCommand(path);
            const args = (node.options || []).map(o => o.required ? '<' + o.name + '>' : '[' + o.name + ']');
            actions.push({ path, description: node.description, args, alias: alias === 'slut' ? undefined : alias });
        }
        visit(commandData, commandData.name);
        result.push({ name: commandData.name, category, description: commandData.description, actions });
    }
    const popular = ['cad', 'erlc', 'aether', 'help', 'play', 'wallet', 'giveaway', 'commands'];
    const rank = entry => popular.includes(entry.name) ? popular.indexOf(entry.name) : popular.length;
    return result.sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name, 'en'));
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
    const commands = await loadCommands({});
    const entries = directory(commands);
    await writeFile(new URL('../website/assets/commands.json', import.meta.url),
        '[\n' + entries.map(entry => JSON.stringify(entry)).join(',\n') + '\n]\n');
    console.log('Indexed', entries.length, 'public commands with', entries.flatMap(x => x.actions).length, 'actions');
}
