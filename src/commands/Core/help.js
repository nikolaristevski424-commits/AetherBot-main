import {
    SlashCommandBuilder,
    ActionRowBuilder,
    ButtonBuilder,
    ButtonStyle,
} from "discord.js";
import { InteractionHelper } from '../../utils/interactionHelper.js';
import { createEmbed } from "../../utils/embeds.js";
import {
    createSelectMenu,
} from "../../utils/components.js";


import { findActions, usageCard } from '../../services/commandGuide.js';
import { getGuildConfig } from '../../services/config/guildConfig.js';
import { logger } from '../../utils/logger.js';

const CATEGORY_SELECT_ID = "help-category-select";
const ALL_COMMANDS_ID = "help-all-commands";
const BUG_REPORT_BUTTON_ID = "help-bug-report";
const HELP_MENU_TIMEOUT_MS = 5 * 60 * 1000;

const CATEGORY_ICONS = {
    Core: "ℹ️",
    Moderation: "🛡️",
    Economy: "💰",
    Music: "🎵",
    Fun: "🎮",
    Leveling: "📊",
    Utility: "🔧",
    Ticket: "🎫",
    Welcome: "👋",
    Giveaway: "🎉",
    Counter: "🔢",
    Tools: "🛠️",
    Search: "🔍",
    "Reaction Roles": "🎭",
    Community: "👥",
    Birthday: "🎂",
    "Join To Create": "🔌",
    Verification: "✅",
};

function formatCategoryName(rawCategory) {
    return rawCategory
        .replace(/_/g, '')
        .replace(/([a-z])([A-Z])/g, '$1 $2')
        .replace(/\b\w/g, (char) => char.toUpperCase());
}

export async function createInitialHelpMenu(client) {
    const categoryDirs = [...new Set([...client.commands.values()].map(cmd => cmd.category))]
        .filter(category => category && category !== 'Developer').sort();

    const options = [
        {
            label: "📋 All Commands",
            description: "Browse every available command in a single list",
            value: ALL_COMMANDS_ID,
        },
        ...categoryDirs.map((category) => {
            const categoryName = formatCategoryName(category);
            const icon = CATEGORY_ICONS[categoryName] || "🔍";
            return {
                label: `${icon} ${categoryName}`,
                description: `View commands in the ${categoryName} category`,
                value: category,
            };
        }),
    ];

    const botName = client?.user?.username || "Bot";
    const embed = createEmbed({
        title: botName + ' · Command guide',
        description: 'Choose a category or type `/help command:` and a keyword to see how to use any command.',
        color: 'primary',
        thumbnail: client.user?.displayAvatarURL?.({ size: 128 }),
        fields: [
            { name: 'Set up a server', value: 'Start with `/setup` in Discord. No DMs needed. Use `/configwizard` for advanced settings.' },
            { name: 'Dispatch a call', value: 'Open `/cad dashboard` or check current positions with `/cad map`.' },
            { name: 'Everyday shortcuts', value: '`/wallet balance` · `/earn daily` · `/lookup user` · `/ping`' },
            { name: 'Aether+', value: 'Check access with `/plus status`. To buy, use `/plus purchase` and open a support ticket.' },
        ],
    });
    embed.setFooter({ text: 'Availability depends on server settings and your Discord roles.' });

    const bugReportButton = new ButtonBuilder()
        .setCustomId(BUG_REPORT_BUTTON_ID)
        .setLabel("Report Bug")
        .setStyle(ButtonStyle.Danger);

    const supportUrl = client?.config?.links?.supportServer;
    const supportButton = supportUrl
        ? new ButtonBuilder()
            .setLabel("Support Server")
            .setURL(supportUrl)
            .setStyle(ButtonStyle.Link)
        : null;

    const selectRow = createSelectMenu(
        CATEGORY_SELECT_ID,
        "Browse by category",
        options,
    );

    const buttonRow = new ActionRowBuilder().addComponents(
        [bugReportButton, supportButton].filter(Boolean),
    );

    return {
        embeds: [embed],
        components: [buttonRow, selectRow],
    };
}

export default {
    slashOnly: true,
    data: new SlashCommandBuilder()
        .setName("help")
        .setDescription('Browse commands or search for a command, option or feature')
        .addStringOption(o => o.setName('command').setDescription('Try "play", "ban" or "cad map"').setAutocomplete(true).setMaxLength(100)),

    async autocomplete(interaction, client) {
        const config = interaction.guildId ? await getGuildConfig(client, interaction.guildId) : {};
        const matches = findActions(client, interaction.options.getFocused(), config, interaction.memberPermissions);
        await interaction.respond(matches.slice(0, 25).map(item => ({
            name: ('/' + item.path + ' · ' + item.description).slice(0, 100), value: item.path,
        })));
    },

    async execute(interaction, guildConfig, client) {
        
        if (!await InteractionHelper.safeDefer(interaction)) return;
        const query = interaction.options.getString('command')?.trim();
        if (query) {
            const results = findActions(client, query, guildConfig, interaction.memberPermissions);
            const match = results[0];
            const term = query.toLowerCase().replace(/^\//, '');
            const exact = match && (results.length === 1 || match.path === term || match.alias === term);
            const embed = exact ? usageCard(match) : createEmbed({
                title: match ? 'Matching commands' : 'No matching commands',
                description: match ? results.slice(0, 10).map(item => '**/' + item.path + '** · ' + item.description).join('\n')
                    : 'Try another keyword or open /help. Some commands require a different role or server setting.',
                footer: match ? 'Choose a result in /help command to see its options.' : null,
            });
            return InteractionHelper.safeEditReply(interaction, { embeds: [embed] });
        }
        
        const { embeds, components } = await createInitialHelpMenu(client);

        await InteractionHelper.safeEditReply(interaction, {
            embeds,
            components,
        });

        setTimeout(async () => {
            try {
                if (!InteractionHelper.isInteractionValid(interaction)) {
                    return;
                }

                const closedEmbed = createEmbed({
                    title: "Help menu closed",
                    description: "Help menu has been closed, use /help again.",
                    color: "secondary",
                });

                await InteractionHelper.safeEditReply(interaction, {
                    embeds: [closedEmbed],
                    components: [],
                });
            } catch (error) {
                logger.debug('Help menu close edit failed (interaction may have expired):', error?.message);
            }
        }, HELP_MENU_TIMEOUT_MS);
    },
};
