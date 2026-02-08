import React, { useMemo, useState } from 'react';
import EquipmentSelectModal from './EquipmentSelectModal';
import { motion } from 'framer-motion';
import {
    Heart, Shield, Sword, Zap,
    User, Target, Star, Layers,
    Axe, Pickaxe, Scissors, Anchor, Apple, Info, ShoppingBag, Edit
} from 'lucide-react';
import { resolveItem, getTierColor } from '@shared/items';
import { getBestItemForSlot, isBetterItem } from '../utils/equipment';
import { ChevronUp, ChevronDown } from 'lucide-react';
import StatBreakdownModal from './StatBreakdownModal';
import { supabase } from '../supabase';


const ProfilePanel = ({ gameState, session, socket, onShowInfo, isMobile, onOpenRenameModal, theme, toggleTheme }) => {
    const isPremium = gameState?.state?.membership?.active && gameState?.state?.membership?.expiresAt > (gameState?._clientTime || Date.now());
    const [selectedSlot, setSelectedSlot] = useState(null);
    const [infoModal, setInfoModal] = useState(null);
    const [breakdownModal, setBreakdownModal] = useState(null);
    const [activePlayers, setActivePlayers] = useState(0);
    const [activeProfileTab, setActiveProfileTab] = useState('EQUIPMENT'); // 'EQUIPMENT' or 'RUNES'
    const [selectedTitle, setSelectedTitle] = useState(gameState?.state?.selectedTitle || 'Lands Explorer');
    const [activeRuneTab, setActiveRuneTab] = useState('GATHERING'); // 'GATHERING', 'REFINING', 'CRAFTING', 'COMBAT'

    // Sync title from gameState when it updates
    React.useEffect(() => {
        if (gameState?.state?.selectedTitle) {
            setSelectedTitle(gameState.state.selectedTitle);
        }
    }, [gameState?.state?.selectedTitle]);

    const handleTitleChange = (newTitle) => {
        setSelectedTitle(newTitle);
        socket.emit('change_title', { title: newTitle });
    };

    const isGoogleLinked = session?.user?.app_metadata?.providers?.includes('google') ||
        session?.user?.identities?.some(id => id.provider === 'google');

    // Fetch Active Players logic (duplicated from Sidebar for Mobile Profile)
    React.useEffect(() => {
        if (!isMobile) return; // Only needed on mobile here

        const fetchActivePlayers = async () => {
            try {
                const apiUrl = import.meta.env.VITE_API_URL;
                const res = await fetch(`${apiUrl}/api/active_players`);
                if (res.ok) {
                    const data = await res.json();
                    setActivePlayers(data.count || 0);
                }
            } catch (err) {
                console.warn('Could not fetch active players count in profile');
            }
        };

        fetchActivePlayers();
        const interval = setInterval(fetchActivePlayers, 15000);
        return () => clearInterval(interval);
    }, [isMobile]);

    const handleEquip = (itemId) => {
        socket.emit('equip_item', { itemId });
    };

    const handleUnequip = (slot) => {
        socket.emit('unequip_item', { slot });
    };

    const name = gameState?.name || 'Explorer';
    const state = gameState?.state || {};
    const { skills = {}, silver = 0, health, maxHealth = 100, equipment = {} } = state;
    const charStats = state.stats || { str: 0, agi: 0, int: 0 };

    const calculatedStats = useMemo(() => {
        // Base stats start at 0
        let str = 0;
        let agi = 0;
        let int = 0;

        // Helper para pegar nível de forma segura
        const getLvl = (key) => (skills[key]?.level || 1);

        // STR: Warrior Class (Mining, Smelting, Warrior Crafting)
        str += getLvl('ORE_MINER');
        str += getLvl('METAL_BAR_REFINER');
        str += getLvl('WARRIOR_CRAFTER');
        str += getLvl('COOKING');
        str += getLvl('FISHING');

        // AGI: Hunter Class (Skinning, Tanning, Hunter Crafting)
        agi += getLvl('ANIMAL_SKINNER');
        agi += getLvl('LEATHER_REFINER');
        agi += getLvl('HUNTER_CRAFTER');
        agi += getLvl('LUMBERJACK');
        agi += getLvl('PLANK_REFINER');

        // INT: Mage Class (Harvesting, Woodcutting, Weaving, Woodworking, Mage Crafting, Herbalism, Distillation, Alchemy)
        int += getLvl('FIBER_HARVESTER');
        int += getLvl('CLOTH_REFINER');
        int += getLvl('MAGE_CRAFTER');
        int += getLvl('HERBALISM');
        int += getLvl('DISTILLATION');
        int += getLvl('ALCHEMY');

        // Apply Multipliers & Cap (Max 100)
        str = Math.min(100, str * 0.2);
        agi = Math.min(100, agi * 0.2);
        int = Math.min(100, int * (1 / 6));

        // Gear Bonuses
        Object.values(equipment).forEach(item => {
            if (item) {
                const fresh = resolveItem(item.id || item.item_id);
                const statsToUse = fresh?.stats || item.stats;
                if (statsToUse) {
                    if (statsToUse.str) str += statsToUse.str;
                    if (statsToUse.agi) agi += statsToUse.agi;
                    if (statsToUse.int) int += statsToUse.int;
                }
            }
        });

        return { str, agi, int };
    }, [skills, equipment]);

    const stats = useMemo(() => {
        // Fallback para cálculo local (útil para updates otimistas antes do servidor responder)
        const gearDamage = Object.values(equipment).reduce((acc, item) => {
            if (!item) return acc;
            const fresh = resolveItem(item.id || item.item_id);
            return acc + (fresh?.stats?.damage || item?.stats?.damage || 0);
        }, 0);

        const gearDefense = Object.values(equipment).reduce((acc, item) => {
            if (!item) return acc;
            const fresh = resolveItem(item.id || item.item_id);
            return acc + (fresh?.stats?.defense || item?.stats?.defense || 0);
        }, 0);

        const gearHP = Object.values(equipment).reduce((acc, item) => {
            if (!item) return acc;
            const fresh = resolveItem(item.id || item.item_id);
            return acc + (fresh?.stats?.hp || item?.stats?.hp || 0);
        }, 0);

        const gearDmgBonus = Object.values(equipment).reduce((acc, item) => {
            if (!item) return acc;
            const fresh = resolveItem(item.id || item.item_id);
            return acc + (fresh?.stats?.dmgBonus || item?.stats?.dmgBonus || 0);
        }, 0);

        // Resolve Weapon Speed
        const weapon = equipment.mainHand;
        const freshWeapon = weapon ? resolveItem(weapon.id || weapon.item_id) : null;
        const weaponSpeed = freshWeapon?.stats?.speed || 0; // No weapon = no speed bonus

        // Resolve Gear Speed (excluding weapon)
        const gearSpeedBonus = Object.entries(equipment).reduce((acc, [slot, item]) => {
            if (!item || slot === 'mainHand') return acc;
            const fresh = resolveItem(item.id || item.item_id);
            return acc + (fresh?.stats?.speed || 0);
        }, 0);

        const totalSpeed = weaponSpeed + gearSpeedBonus + (calculatedStats.agi * 2);
        const finalAttackSpeed = Math.max(200, 2000 - totalSpeed);

        // Helper para ferramentas
        const getToolEff = (toolSlot) => {
            const tool = equipment[toolSlot];
            if (!tool) return 0;
            const fresh = resolveItem(tool.id || tool.item_id);
            return fresh?.stats?.efficiency || 0;
        };

        let globalEff = Object.values(equipment).reduce((acc, item) => {
            if (!item) return acc;
            const fresh = resolveItem(item.id || item.item_id);
            const statsToUse = fresh?.stats || item.stats;
            const effVal = typeof statsToUse?.efficiency === 'object' ? (statsToUse.efficiency.GLOBAL || 0) : 0;
            return acc + effVal;
        }, 0);

        if (isPremium) {
            globalEff += 10; // Add 10% (or 10 points, assuming 10 means 10%)
        }

        return {
            hp: health !== undefined ? health : (100 + (calculatedStats.str * 10) + gearHP),
            maxHp: 100 + (calculatedStats.str * 10) + gearHP,
            damage: Math.floor((5 + (calculatedStats.str * 1) + (calculatedStats.agi * 1) + (calculatedStats.int * 1) + gearDamage) * (1 + gearDmgBonus)),
            defense: gearDefense,
            attackSpeed: finalAttackSpeed,
            str: calculatedStats.str,
            agi: calculatedStats.agi,
            int: calculatedStats.int,
            efficiency: {
                WOOD: (skills.LUMBERJACK?.level || 1) * 0.2 + getToolEff('tool_axe') + globalEff,
                ORE: (skills.ORE_MINER?.level || 1) * 0.2 + getToolEff('tool_pickaxe') + globalEff,
                HIDE: (skills.ANIMAL_SKINNER?.level || 1) * 0.2 + getToolEff('tool_knife') + globalEff,
                FIBER: (skills.FIBER_HARVESTER?.level || 1) * 0.2 + getToolEff('tool_sickle') + globalEff,
                HERB: (skills.HERBALISM?.level || 1) * 0.2 + globalEff, // No tool for now? Or maybe sickle?
                FISH: (skills.FISHING?.level || 1) * 0.2 + getToolEff('tool_rod') + globalEff,
                PLANK: (skills.PLANK_REFINER?.level || 1) * 0.2 + globalEff,
                METAL: (skills.METAL_BAR_REFINER?.level || 1) * 0.2 + globalEff,
                LEATHER: (skills.LEATHER_REFINER?.level || 1) * 0.2 + globalEff,
                CLOTH: (skills.CLOTH_REFINER?.level || 1) * 0.2 + globalEff,
                EXTRACT: (skills.DISTILLATION?.level || 1) * 0.2 + globalEff,
                WARRIOR: (skills.WARRIOR_CRAFTER?.level || 1) * 0.2 + globalEff,
                HUNTER: (skills.HUNTER_CRAFTER?.level || 1) * 0.2 + globalEff,
                MAGE: (skills.MAGE_CRAFTER?.level || 1) * 0.2 + globalEff,
                ALCHEMY: (skills.ALCHEMY?.level || 1) * 0.2 + globalEff,
                TOOLS: (skills.TOOL_CRAFTER?.level || 1) * 0.2 + globalEff,
                COOKING: (skills.COOKING?.level || 1) * 0.2 + globalEff,
                GLOBAL: globalEff
            },
            silverMultiplier: 1.0 + (calculatedStats.int * 0.005) + (isPremium ? 0.10 : 0)
        };
    }, [gameState?.calculatedStats, calculatedStats, health, skills, equipment, isPremium]);

    const activeRuneBuffs = useMemo(() => {
        const summary = {};
        Object.entries(equipment).forEach(([slot, item]) => {
            if (slot.startsWith('rune_') && item) {
                const parts = slot.split('_');
                const act = parts[1];
                const eff = parts[2];

                const freshItem = resolveItem(item.id || item.item_id);
                if (freshItem) {
                    const starBonus = { 1: 1, 2: 3, 3: 5, 4: 7, 5: 10 };
                    const bonusValue = (freshItem.tier - 1) * 5 + (starBonus[freshItem.stars] || freshItem.stars);
                    if (!summary[act]) summary[act] = {};
                    summary[act][eff] = (summary[act][eff] || 0) + bonusValue;
                }
            }
        });
        return summary;
    }, [equipment]);

    const avgIP = useMemo(() => {
        const combatSlots = ['helmet', 'chest', 'boots', 'gloves', 'cape', 'mainHand', 'offHand'];
        let totalIP = 0;

        combatSlots.forEach(slot => {
            const rawItem = equipment[slot];
            if (rawItem) {
                // Resolve item to ensure we have the 'ip' field even if it's missing in the cached raw state
                const item = { ...rawItem, ...resolveItem(rawItem.id || rawItem.item_id) };
                totalIP += item.ip || 0;
            }
        });

        // Always divide by 7 (the number of combat slots) to ensure removing items lowers the score
        return Math.floor(totalIP / 7);
    }, [equipment]);

    const EquipmentSlot = ({ slot, icon, label, item: rawItem, onClick, onShowInfo }) => {
        // Resolve item to ensure we have latest stats and rarity color (even for Normal items if logic changes, but mostly for _Q items)
        const item = rawItem ? { ...rawItem, ...resolveItem(rawItem.id || rawItem.item_id) } : null;

        const tierColor = item ? '#666' : 'var(--glass-bg)';

        // Logic: STRICTLY use rarity color. Tier color does NOT affect border.
        // Normal items (Quality 0) will use their defined rarity color (usually White/#fff).
        const borderColor = item && item.rarityColor ? item.rarityColor : 'var(--border)';
        const hasQuality = (item && item.quality > 0) || (item && item.stars > 0);

        // Upgrade Detection
        const hasUpgrade = useMemo(() => {
            const best = getBestItemForSlot(slot, state.inventory || {});
            return isBetterItem(best, item);
        }, [slot, state.inventory, item]);

        return (
            <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '4px' }}>
                <div style={{
                    width: '64px',
                    height: '64px',
                    background: 'rgba(0,0,0,0.3)',
                    border: `2px solid ${borderColor}`,
                    borderRadius: '10px',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    position: 'relative',
                    cursor: 'pointer',
                    cursor: 'pointer',
                    transition: '0.2s',
                    boxShadow: hasQuality ? `0 0 10px ${borderColor}66` : 'none',
                    position: 'relative'
                }}
                    onClick={onClick}
                >
                    {/* Upgrade Indicator */}
                    {hasUpgrade && (
                        <div style={{
                            position: 'absolute',
                            top: -8,
                            right: -8,
                            background: '#22c55e', // Green-500
                            borderRadius: '50%',
                            width: '20px',
                            height: '20px',
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            border: '2px solid var(--panel-bg)',
                            boxShadow: '0 0 10px rgba(34, 197, 94, 0.5)',
                            zIndex: 10,
                            animation: 'pulse 1.5s infinite'
                        }}>
                            <ChevronUp size={14} color="#fff" strokeWidth={3} />
                        </div>
                    )}
                    {item ? (
                        <div style={{ color: tierColor, display: 'flex', flexDirection: 'column', alignItems: 'center' }}>
                            <span style={{ fontSize: '0.6rem', fontWeight: 'bold', position: 'absolute', top: 2, left: 4 }}>T{item.tier}</span>
                            {/* Quantidade (especialmente para food) */}
                            {((typeof item.amount === 'object' ? item.amount.amount : item.amount) > 1) && (
                                <span style={{
                                    position: 'absolute',
                                    bottom: 2,
                                    left: 4,
                                    fontSize: '0.7rem',
                                    color: '#fff',
                                    fontWeight: '900',
                                    textShadow: '0 1px 3px rgba(0,0,0,1)'
                                }}>
                                    {typeof item.amount === 'object' ? item.amount.amount : item.amount}
                                </span>
                            )}
                            {/* Se tiver qualidade ou estrelas, mostrar indicadores */}
                            {hasQuality && (
                                <div style={{ position: 'absolute', top: 2, right: 2, display: 'flex', gap: '1px' }}>
                                    {Array.from({ length: item.stars || 1 }).map((_, i) => (
                                        <Star key={i} size={10} color={borderColor} fill={borderColor} />
                                    ))}
                                </div>
                            )}
                            {/* Botão de Info (i) */}
                            <div
                                style={{
                                    position: 'absolute',
                                    bottom: 2,
                                    right: 4,
                                    opacity: 0.6,
                                    cursor: 'help'
                                }}
                                onClick={(e) => {
                                    e.stopPropagation();
                                    onShowInfo(item);
                                }}
                            >
                                <Info size={12} color="var(--text-dim)" />
                            </div>
                            <div style={{ width: '40px', height: '40px', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                                {item.icon ? (
                                    <img src={item.icon} style={{ width: '100%', height: '100%', objectFit: 'contain' }} alt="" />
                                ) : (
                                    <PackageIcon type={item.type} size={24} />
                                )}
                            </div>
                        </div>
                    ) : (
                        <div style={{ opacity: 0.3, color: 'var(--text-dim)', display: 'flex', flexDirection: 'column', alignItems: 'center' }}>
                            {icon}
                            <span style={{ fontSize: '0.5rem', fontWeight: 'bold', marginTop: '2px', textTransform: 'uppercase', letterSpacing: '0.5px' }}>{label}</span>
                        </div>
                    )}
                </div>
                {item && (
                    <span style={{
                        fontSize: '0.55rem',
                        color: '#bbb',
                        textAlign: 'center',
                        maxWidth: '80px',
                        lineHeight: '1.1',
                        minHeight: '2em', // Reserve space for 2 lines
                        display: '-webkit-box',
                        WebkitLineClamp: 2,
                        WebkitBoxOrient: 'vertical',
                        overflow: 'hidden'
                    }}>
                        {item.name}
                    </span>
                )}
            </div>
        );
    };



    const PackageIcon = ({ type, size }) => {
        if (type === 'WEAPON') return <Sword size={size} />;
        if (type === 'ARMOR') return <Shield size={size} />;
        if (type === 'HELMET') return <User size={size} />;
        if (type === 'BOOTS') return <Target size={size} />;
        if (type === 'CAPE') return <Layers size={size} />;
        if (type === 'TOOL_AXE') return <Axe size={size} />;
        if (type === 'TOOL_PICKAXE') return <Pickaxe size={size} />;
        return <Star size={size} />;
    };

    // Helper para pegar nível de forma segura (duplicado do useMemo acima, mas ok para render)
    const getLvl = (key) => (skills[key]?.level || 1);

    const fmtSkill = (label, key, mult) => {
        const lvl = getLvl(key);
        const pts = (lvl * mult).toFixed(1); // Keep 1 decimal for clarity
        return `• ${label} = LVL ${lvl} = ${pts} pts`;
    };

    const agiBreakdown = `BENEFITS:
• +1 Base Damage per Point = +${Math.floor(calculatedStats.agi)} DMG
• -2ms Attack Speed Delay per Point = -${Math.floor(calculatedStats.agi * 2)}ms

Sources:
${fmtSkill('Animal Skinner', 'ANIMAL_SKINNER', 0.2)}
${fmtSkill('Leather Refiner', 'LEATHER_REFINER', 0.2)}
${fmtSkill('Hunter Crafter', 'HUNTER_CRAFTER', 0.2)}
${fmtSkill('Lumberjack', 'LUMBERJACK', 0.2)}
${fmtSkill('Plank Refiner', 'PLANK_REFINER', 0.2)}

Multiplier: 0.2 per Level (Max 100 Total)`;

    const strBreakdown = `BENEFITS:
• +10 Max Health (HP) per Point = +${Math.floor(calculatedStats.str * 10)} HP
• +1 Base Damage per Point = +${Math.floor(calculatedStats.str)} DMG

Sources:
${fmtSkill('Ore Miner', 'ORE_MINER', 0.2)}
${fmtSkill('Metal Bar Refiner', 'METAL_BAR_REFINER', 0.2)}
${fmtSkill('Warrior Crafter', 'WARRIOR_CRAFTER', 0.2)}
${fmtSkill('Cooking', 'COOKING', 0.2)}
${fmtSkill('Fishing', 'FISHING', 0.2)}

Multiplier: 0.2 per Level (Max 100 Total)`;

    const intBreakdown = `BENEFITS:
• +0.5% Global XP Gain per Point = +${(calculatedStats.int * 0.5).toFixed(1)}% XP
• +0.5% Silver Yield per Point = +${(calculatedStats.int * 0.5).toFixed(1)}% Silver
• +1 Base Damage per Point = +${Math.floor(calculatedStats.int)} DMG

Sources:
${fmtSkill('Fiber Harvester', 'FIBER_HARVESTER', 1 / 6)}
${fmtSkill('Cloth Refiner', 'CLOTH_REFINER', 1 / 6)}
${fmtSkill('Mage Crafter', 'MAGE_CRAFTER', 1 / 6)}
${fmtSkill('Herbalism', 'HERBALISM', 1 / 6)}
${fmtSkill('Distillation', 'DISTILLATION', 1 / 6)}
${fmtSkill('Alchemy', 'ALCHEMY', 1 / 6)}

Multiplier: ~0.16 per Level (Max 100 Total)`;

    if (!gameState) return <div style={{ padding: 20, textAlign: 'center', opacity: 0.5 }}>Loading data...</div>;

    return (
        <>
            <div className="glass-panel" style={{
                height: '100%',
                width: '100%',
                display: 'flex',
                flexDirection: 'column',
                overflow: 'hidden', // Keeps rounded corners
                borderRadius: '16px',
                background: 'var(--panel-bg)',
                minHeight: 0 // Crucial for nested flex scrolling
            }}>
                <div className="scroll-container" style={{
                    padding: isMobile ? '20px' : '30px',
                    paddingBottom: '130px',
                    overflowY: 'auto',
                    flex: 1
                }}>

                    {/* MOBILE MENU SECTION */}
                    {isMobile && (
                        <div style={{ marginBottom: '30px', paddingBottom: '20px', borderBottom: '1px solid var(--border)' }}>
                            <div style={{ display: 'flex', gap: '10px', alignItems: 'center', marginBottom: '15px' }}>


                                {/* Theme Toggle */}
                                <button onClick={toggleTheme} style={{
                                    display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '8px',
                                    flex: 1, height: '40px', background: 'var(--accent-soft)',
                                    borderRadius: '12px', border: '1px solid var(--border)', color: 'var(--accent)',
                                    fontSize: '0.75rem', fontWeight: 'bold'
                                }}>
                                    {theme === 'dark' ? (
                                        <><React.Fragment>☀️</React.Fragment> Switch to Light Mode</>
                                    ) : (
                                        <><React.Fragment>🌙</React.Fragment> Switch to Dark Mode</>
                                    )}
                                </button>

                                {/* Discord */}
                                <a href="https://discord.gg/mMrBuBHW5q" target="_blank" rel="noopener noreferrer" style={{
                                    display: 'flex', alignItems: 'center', justifyContent: 'center',
                                    width: '40px', height: '40px', background: '#5865F2',
                                    borderRadius: '12px', color: '#fff'
                                }}>
                                    <svg width="20" height="20" viewBox="0 0 127.14 96.36" fill="currentColor">
                                        <path d="M107.7,8.07A105.15,105.15,0,0,0,81.47,0a72.06,72.06,0,0,0-3.36,6.83A97.68,97.68,0,0,0,49,6.83,72.37,72.37,0,0,0,45.64,0,105.89,105.89,0,0,0,19.39,8.09C2.71,32.65-1.82,56.6.4,80.21a105.73,105.73,0,0,0,32.17,16.15,77.7,77.7,0,0,0,6.89-11.11,68.42,68.42,0,0,1-10.85-5.18c.91-.66,1.8-1.34,2.66-2a75.57,75.57,0,0,0,64.32,0c.87.71,1.76,1.39,2.66,2a68.68,68.68,0,0,1-10.87,5.19,77,77,0,0,0,6.89,11.1,105.25,105.25,0,0,0,32.19-16.14c3.39-28.32-5.42-52.09-23.75-72.13ZM42.45,65.69C36.18,65.69,31,60,31,53s5.07-12.72,11.41-12.72S54,46,53.86,53,48.81,65.69,42.45,65.69Zm42.24,0C78.41,65.69,73.25,60,73.25,53s5-12.72,11.44-12.72S96.11,46,96,53,91,65.69,84.69,65.69Z" />
                                    </svg>
                                </a>
                            </div>



                            {/* Membership Status for Mobile */}
                            {gameState?.state?.membership?.active && gameState?.state?.membership?.expiresAt > Date.now() && (
                                <div style={{
                                    marginTop: '15px',
                                    background: 'var(--panel-bg)',
                                    borderRadius: '8px',
                                    padding: '12px',
                                    border: '1px solid rgba(34, 197, 94, 0.2)',
                                    display: 'flex', justifyContent: 'space-between', alignItems: 'center'
                                }}>
                                    <div style={{ display: 'flex', flexDirection: 'column' }}>
                                        <span style={{ fontSize: '0.8rem', fontWeight: '600', color: '#4ade80' }}>Premium</span>
                                        <span style={{ fontSize: '0.65rem', color: 'var(--text-dim)' }}>
                                            Expires: {new Date(gameState.state.membership.expiresAt).toLocaleDateString('pt-BR')}
                                        </span>
                                    </div>
                                    <span style={{ fontSize: '0.65rem', background: 'rgba(34, 197, 94, 0.2)', color: '#4ade80', padding: '2px 8px', borderRadius: '4px', fontWeight: 'bold' }}>ACTIVE</span>
                                </div>
                            )}
                        </div>
                    )}

                    {/* Header com IP - HUB Style */}
                    <div style={{
                        display: 'flex',
                        justifyContent: 'space-between',
                        alignItems: 'center',
                        borderBottom: '1px solid var(--border)',
                        paddingBottom: '20px',
                        marginBottom: '30px'
                    }}>
                        <div>
                            <h2 style={{ margin: 0, color: 'var(--text-main)', fontSize: '1.4rem', fontWeight: '900', letterSpacing: '1px', display: 'flex', alignItems: 'center', gap: '10px' }}>
                                {name}
                                {state.pendingNameChange && (
                                    <button
                                        onClick={() => onOpenRenameModal && onOpenRenameModal()}
                                        style={{
                                            background: 'none',
                                            border: 'none',
                                            cursor: 'pointer',
                                            color: '#fbbf24', // Yellow-400
                                            padding: 0,
                                            display: 'flex'
                                        }}
                                        title="Rename Character"
                                    >
                                        <Edit size={18} />
                                    </button>
                                )}
                            </h2>
                            {/* Title Dropdown with Auto-Width */}
                            <div style={{
                                display: 'grid',
                                alignItems: 'center',
                                marginTop: '4px',
                                position: 'relative',
                                width: 'fit-content'
                            }}>
                                {/* Ghost element to force width */}
                                <div style={{
                                    gridArea: '1 / 1',
                                    visibility: 'hidden',
                                    fontSize: '0.65rem',
                                    fontWeight: '900',
                                    letterSpacing: '1.5px',
                                    paddingRight: '20px', // Space for Chevron
                                    whiteSpace: 'nowrap'
                                }}>
                                    {selectedTitle || 'No Title'}
                                </div>

                                <select
                                    value={selectedTitle || 'None'}
                                    onChange={(e) => handleTitleChange(e.target.value)}
                                    style={{
                                        gridArea: '1 / 1',
                                        fontSize: '0.65rem',
                                        fontWeight: '900',
                                        letterSpacing: '1.5px',
                                        background: !selectedTitle || selectedTitle === 'None'
                                            ? 'var(--text-dim)'
                                            : selectedTitle === 'Eternal Legend'
                                                ? 'linear-gradient(90deg, #ffd700, #ff8c00)'
                                                : selectedTitle === 'Dungeon Master'
                                                    ? 'linear-gradient(90deg, #a855f7, #6366f1)'
                                                    : selectedTitle === 'Resource Tycoon'
                                                        ? 'linear-gradient(90deg, #22c55e, #10b981)'
                                                        : 'linear-gradient(90deg, #60a5fa, #3b82f6)',
                                        WebkitBackgroundClip: 'text',
                                        WebkitTextFillColor: 'transparent',
                                        border: 'none',
                                        padding: '4px 20px 4px 0px',
                                        borderRadius: '4px',
                                        cursor: 'pointer',
                                        outline: 'none',
                                        appearance: 'none',
                                        width: '100%',
                                        textAlign: 'left',
                                        opacity: (!selectedTitle || selectedTitle === 'None') ? 0.5 : 1,
                                        zIndex: 2
                                    }}
                                >
                                    <option value="None">No Title</option>
                                    {(gameState?.state?.unlockedTitles || []).map(title => (
                                        <option key={title} value={title}>
                                            {title}
                                        </option>
                                    ))}
                                </select>
                                <ChevronDown size={14} style={{
                                    gridArea: '1 / 1',
                                    justifySelf: 'end',
                                    pointerEvents: 'none',
                                    color: 'var(--text-dim)',
                                    opacity: 0.5,
                                    zIndex: 1
                                }} />
                            </div>
                        </div>
                        <div style={{ textAlign: 'right' }}>
                            {/* Item Power */}
                            <div style={{ fontSize: '1.8rem', fontWeight: '900', color: '#d4af37', textShadow: '0 0 15px rgba(212, 175, 55, 0.2)' }}>{avgIP}</div>
                            <div style={{ fontSize: '0.55rem', color: 'var(--text-dim)', fontWeight: '900', letterSpacing: '1px' }}>ITEM POWER</div>
                        </div>
                    </div>

                    {/* Tab Navigation */}
                    <div style={{
                        display: 'flex',
                        gap: '10px',
                        marginBottom: '25px',
                        padding: '4px',
                        background: 'rgba(0,0,0,0.2)',
                        borderRadius: '12px',
                        border: '1px solid var(--border)'
                    }}>
                        <button
                            onClick={() => setActiveProfileTab('EQUIPMENT')}
                            style={{
                                flex: 1,
                                padding: '10px',
                                borderRadius: '8px',
                                border: 'none',
                                background: activeProfileTab === 'EQUIPMENT' ? 'var(--accent-soft)' : 'transparent',
                                color: activeProfileTab === 'EQUIPMENT' ? 'var(--accent)' : 'var(--text-dim)',
                                fontWeight: 'bold',
                                fontSize: '0.8rem',
                                cursor: 'pointer',
                                transition: '0.2s',
                                display: 'flex',
                                alignItems: 'center',
                                justifyContent: 'center',
                                gap: '8px'
                            }}
                        >
                            <Sword size={16} /> EQUIPMENT
                        </button>
                        <button
                            onClick={() => setActiveProfileTab('RUNES')}
                            style={{
                                flex: 1,
                                padding: '10px',
                                borderRadius: '8px',
                                border: 'none',
                                background: activeProfileTab === 'RUNES' ? 'var(--accent-soft)' : 'transparent',
                                color: activeProfileTab === 'RUNES' ? 'var(--accent)' : 'var(--text-dim)',
                                fontWeight: 'bold',
                                fontSize: '0.8rem',
                                cursor: 'pointer',
                                transition: '0.2s',
                                display: 'flex',
                                alignItems: 'center',
                                justifyContent: 'center',
                                gap: '8px'
                            }}
                        >
                            <Zap size={16} /> RUNES
                        </button>
                    </div>

                    {activeProfileTab === 'EQUIPMENT' ? (
                        <>

                            {/* Barra de Vida - Sophisticated */}
                            <div style={{ marginBottom: '35px' }}>
                                <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.65rem', marginBottom: '8px', fontWeight: '900', letterSpacing: '1px', color: '#888' }}>
                                    <span>VITALITY</span>
                                    <span style={{ color: 'var(--text-main)' }}>{Math.floor(stats.hp)} / {Math.floor(stats.maxHp)} HP</span>
                                </div>
                                <div style={{ background: 'rgba(255, 0, 0, 0.05)', height: '6px', borderRadius: '10px', overflow: 'hidden', border: '1px solid rgba(255, 0, 0, 0.1)' }}>
                                    <motion.div
                                        initial={{ width: 0 }}
                                        animate={{ width: `${(stats.hp / stats.maxHp) * 100}%` }}
                                        style={{ height: '100%', background: 'linear-gradient(90deg, #ff4d4d, #b30000)' }}
                                    />
                                </div>
                            </div>

                            {/* Grid de Equipamentos - Compact Layout */}
                            <div style={{
                                display: 'grid',
                                gridTemplateColumns: 'repeat(3, auto)',
                                gap: isMobile ? '10px' : '15px',
                                marginBottom: '40px',
                                justifyContent: 'center',
                                padding: isMobile ? '10px 5px' : '25px',
                            }}>
                                <EquipmentSlot slot="cape" icon={<Layers size={20} />} label="CAPE" item={equipment.cape} onClick={() => setSelectedSlot('cape')} onShowInfo={onShowInfo} />
                                <EquipmentSlot slot="helmet" icon={<User size={20} />} label="HEAD" item={equipment.helmet} onClick={() => setSelectedSlot('helmet')} onShowInfo={onShowInfo} />
                                <EquipmentSlot slot="food" icon={<Apple size={20} />} label="FOOD" item={equipment.food} onClick={() => setSelectedSlot('food')} onShowInfo={onShowInfo} />

                                <EquipmentSlot slot="gloves" icon={<Shield size={20} />} label="HANDS" item={equipment.gloves} onClick={() => setSelectedSlot('gloves')} onShowInfo={onShowInfo} />
                                <EquipmentSlot slot="chest" icon={<Shield size={20} />} label="CHEST" item={equipment.chest} onClick={() => setSelectedSlot('chest')} onShowInfo={onShowInfo} />
                                <EquipmentSlot slot="offHand" icon={<Target size={20} />} label="OFF-HAND" item={equipment.offHand} onClick={() => setSelectedSlot('offHand')} onShowInfo={onShowInfo} />

                                <EquipmentSlot slot="mainHand" icon={<Sword size={20} />} label="WEAPON" item={equipment.mainHand} onClick={() => setSelectedSlot('mainHand')} onShowInfo={onShowInfo} />
                                <EquipmentSlot slot="boots" icon={<Target size={20} />} label="FEET" item={equipment.boots} onClick={() => setSelectedSlot('boots')} onShowInfo={onShowInfo} />
                                <div style={{
                                    width: '64px',
                                    height: '64px',
                                    border: '2px dashed var(--border)',
                                    borderRadius: '12px',
                                    background: 'var(--bg-dark)',
                                    display: 'flex',
                                    flexDirection: 'column',
                                    alignItems: 'center',
                                    justifyContent: 'center',
                                    color: 'rgba(255,255,255,0.15)',
                                    cursor: 'not-allowed'
                                }}>
                                    <div style={{ fontSize: '0.6rem', fontWeight: 'bold' }}>LOCKED</div>
                                </div>
                            </div>

                            {/* Gathering Tools - New Section */}
                            <div style={{ marginBottom: '40px' }}>
                                <h4 style={{ color: 'var(--accent, #d4af37)', fontSize: '0.8rem', textTransform: 'uppercase', marginBottom: '1rem', textAlign: 'center', letterSpacing: '1px' }}>Gathering Tools</h4>
                                <div style={{
                                    display: 'flex',
                                    justifyContent: 'center',
                                    gap: '10px',
                                    flexWrap: 'wrap'
                                }}>
                                    <EquipmentSlot slot="tool_axe" icon={<Axe size={20} />} label="AXE" item={equipment.tool_axe} onClick={() => setSelectedSlot('tool_axe')} onShowInfo={onShowInfo} />
                                    <EquipmentSlot slot="tool_pickaxe" icon={<Pickaxe size={20} />} label="PICKAXE" item={equipment.tool_pickaxe} onClick={() => setSelectedSlot('tool_pickaxe')} onShowInfo={onShowInfo} />
                                    <EquipmentSlot slot="tool_sickle" icon={<Scissors size={20} />} label="SICKLE" item={equipment.tool_sickle} onClick={() => setSelectedSlot('tool_sickle')} onShowInfo={onShowInfo} />
                                    <EquipmentSlot slot="tool_knife" icon={<Sword size={20} style={{ transform: 'rotate(45deg)' }} />} label="KNIFE" item={equipment.tool_knife} onClick={() => setSelectedSlot('tool_knife')} onShowInfo={onShowInfo} />
                                    <EquipmentSlot slot="tool_rod" icon={<Anchor size={20} />} label="ROD" item={equipment.tool_rod} onClick={() => setSelectedSlot('tool_rod')} onShowInfo={onShowInfo} />
                                    <EquipmentSlot slot="tool_pouch" icon={<ShoppingBag size={20} />} label="POUCH" item={equipment.tool_pouch} onClick={() => setSelectedSlot('tool_pouch')} onShowInfo={onShowInfo} />
                                </div>
                            </div>



                            {/* Attributes - Clean HUB Style */}
                            <div style={{
                                display: 'flex',
                                justifyContent: 'space-around',
                                background: 'var(--accent-soft)',
                                padding: '20px',
                                borderRadius: '12px',
                                marginBottom: '30px',
                                border: '1px solid var(--border)'
                            }}>
                                {[
                                    { label: 'STR', value: stats.str, color: '#ff4444', desc: strBreakdown },
                                    { label: 'AGI', value: stats.agi, color: '#4caf50', desc: agiBreakdown },
                                    { label: 'INT', value: stats.int, color: '#2196f3', desc: intBreakdown }
                                ].map(stat => (
                                    <div key={stat.label} style={{ textAlign: 'center' }}>
                                        <div
                                            onClick={() => setInfoModal({ title: stat.label, desc: stat.desc })}
                                            style={{ fontSize: '0.55rem', color: 'var(--text-dim)', fontWeight: '900', letterSpacing: '1px', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '4px', cursor: 'pointer' }}
                                        >
                                            {stat.label}
                                            <div style={{ display: 'flex', alignItems: 'center' }}>
                                                <Info size={10} color="#777" />
                                            </div>
                                        </div>
                                        <div style={{ fontSize: '1.6rem', fontWeight: '900', color: stat.color }}>{parseFloat(Number(stat.value).toFixed(2))}</div>
                                    </div>
                                ))}
                            </div>

                            {/* Combat & Action Stats - New Section */}
                            <div style={{
                                display: 'grid',
                                gridTemplateColumns: 'repeat(3, 1fr)',
                                gap: '10px',
                                background: 'rgba(0,0,0,0.2)',
                                padding: '12px',
                                borderRadius: '12px',
                                marginBottom: '30px',
                                border: '1px solid var(--border)'
                            }}>
                                <div style={{ textAlign: 'center', cursor: 'pointer' }} onClick={() => setBreakdownModal({ type: 'DAMAGE', value: Math.floor(stats.damage) })}>
                                    <div style={{ fontSize: '0.55rem', color: '#888', fontWeight: 'bold', marginBottom: '4px', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '3px' }}>
                                        <Sword size={10} color="#ff4444" /> DMG
                                    </div>
                                    <div style={{ fontSize: '1rem', fontWeight: '900', color: 'var(--text-main)' }}>{Math.floor(stats.damage)}</div>
                                </div>
                                <div style={{ textAlign: 'center', cursor: 'pointer' }} onClick={() => setBreakdownModal({ type: 'DEFENSE', value: Math.floor(stats.defense) })}>
                                    <div style={{ fontSize: '0.55rem', color: '#888', fontWeight: 'bold', marginBottom: '4px', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '3px' }}>
                                        <Shield size={10} color="#4caf50" /> DEF
                                    </div>
                                    <div style={{ fontSize: '1rem', fontWeight: '900', color: 'var(--text-main)' }}>{Math.floor(stats.defense)}</div>
                                </div>
                                <div style={{ textAlign: 'center', cursor: 'pointer' }} onClick={() => setBreakdownModal({ type: 'SPEED', value: Math.floor(stats.attackSpeed) })}>
                                    <div style={{ fontSize: '0.55rem', color: '#888', fontWeight: 'bold', marginBottom: '4px', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '3px' }}>
                                        <Zap size={10} color="#2196f3" /> SPEED
                                    </div>
                                    <div style={{ fontSize: '1rem', fontWeight: '900', color: 'var(--text-main)' }}>
                                        {(1000 / stats.attackSpeed).toFixed(1)} h/s
                                    </div>
                                </div>
                            </div>

                            <div style={{ borderTop: '1px solid var(--border)', paddingTop: '30px' }}>
                                <h4 style={{ color: 'var(--text-main)', fontSize: '0.7rem', fontWeight: '900', textTransform: 'uppercase', marginBottom: '20px', letterSpacing: '2px', opacity: 0.8, textAlign: 'center' }}>Skill Efficiency</h4>
                                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(1, 1fr)', gap: '10px' }}>
                                    <div style={{ display: 'grid', gridTemplateColumns: isMobile ? '1fr' : 'repeat(3, 1fr)', gap: '10px' }}>
                                        <EfficiencyCard title="Gathering" items={[
                                            { id: 'WOOD', label: 'Woodcutting' },
                                            { id: 'ORE', label: 'Mining' },
                                            { id: 'HIDE', label: 'Skinning' },
                                            { id: 'FIBER', label: 'Fiber' },
                                            { id: 'FISH', label: 'Fishing' },
                                            { id: 'HERB', label: 'Herbalism' }
                                        ]} stats={stats} onShowBreakdown={(id, total) => setBreakdownModal({ type: 'EFFICIENCY', value: { id, total } })} />
                                        <EfficiencyCard title="Refining" items={[
                                            { id: 'PLANK', label: 'Planks' },
                                            { id: 'METAL', label: 'Bars' },
                                            { id: 'LEATHER', label: 'Leathers' },
                                            { id: 'CLOTH', label: 'Cloth' },
                                            { id: 'EXTRACT', label: 'Distillation' }
                                        ]} stats={stats} onShowBreakdown={(id, total) => setBreakdownModal({ type: 'EFFICIENCY', value: { id, total } })} />
                                        <EfficiencyCard title="Crafting" items={[
                                            { id: 'WARRIOR', label: 'Warrior Gear' },
                                            { id: 'HUNTER', label: 'Hunter Gear' },
                                            { id: 'MAGE', label: 'Mage Gear' },
                                            { id: 'COOKING', label: 'Cooking' },
                                            { id: 'ALCHEMY', label: 'Alchemy' },
                                            { id: 'TOOLS', label: 'Tools' }
                                        ]} stats={stats} onShowBreakdown={(id, total) => setBreakdownModal({ type: 'EFFICIENCY', value: { id, total } })} />
                                    </div>
                                </div>
                            </div>

                            {/* Account Management Section */}
                            <div style={{ borderTop: '1px solid var(--border)', marginTop: '40px', paddingTop: '30px' }}>
                                <h4 style={{ color: 'var(--text-main)', fontSize: '0.7rem', fontWeight: '900', textTransform: 'uppercase', marginBottom: '15px', letterSpacing: '2px', opacity: 0.8 }}>Account Settings</h4>

                                <div style={{ background: 'rgba(255,255,255,0.02)', padding: '20px', borderRadius: '12px', border: '1px solid var(--border)' }}>
                                    <p style={{ fontSize: '0.75rem', color: '#888', marginBottom: '15px', lineHeight: '1.4' }}>
                                        {isGoogleLinked
                                            ? "Your account is successfully linked to Google. You can use one-click login anytime."
                                            : "Link your Google account to enable one-click login and secure your progress. This is recommended if you registered with an email/password."}
                                    </p>

                                    {isGoogleLinked ? (
                                        <div style={{
                                            display: 'inline-flex',
                                            alignItems: 'center',
                                            gap: '10px',
                                            padding: '10px 20px',
                                            background: 'rgba(34, 197, 94, 0.1)',
                                            border: '1px solid rgba(34, 197, 94, 0.3)',
                                            borderRadius: '8px',
                                            color: '#4ade80',
                                            fontSize: '0.85rem',
                                            fontWeight: '600'
                                        }}>
                                            <svg width="18" height="18" viewBox="0 0 18 18">
                                                <path fill="#4285F4" d="M17.64 9.2c0-.637-.057-1.251-.164-1.84H9v3.481h4.844c-.209 1.125-.843 2.078-1.796 2.717v2.248h2.908c1.702-1.567 2.684-3.874 2.684-6.615z" />
                                                <path fill="#34A853" d="M9 18c2.43 0 4.467-.806 5.956-2.18l-2.908-2.248c-.806.54-1.836.86-3.048.86-2.344 0-4.328-1.584-5.036-3.711H.957v2.332C2.438 15.983 5.482 18 9 18z" />
                                                <path fill="#FBBC05" d="M3.964 10.719c-.18-.54-.282-1.117-.282-1.719s.102-1.179.282-1.719V4.949H.957C.347 6.169 0 7.548 0 9s.347 2.831.957 4.051l3.007-2.332z" />
                                                <path fill="#EA4335" d="M9 3.58c1.321 0 2.508.454 3.44 1.345l2.582-2.58C13.463.891 11.426 0 9 0 5.482 0 2.438 2.017.957 4.949L3.964 7.28c.708-2.127 2.692-3.711 5.036-3.711z" />
                                            </svg>
                                            GOOGLE ACCOUNT LINKED
                                        </div>
                                    ) : (
                                        <button
                                            onClick={async () => {
                                                const { error } = await supabase.auth.linkIdentity({
                                                    provider: 'google',
                                                    options: { redirectTo: window.location.origin }
                                                });
                                                if (error) alert(error.message);
                                                else alert('Verification email sent or linking process started. Follow the instructions to complete.');
                                            }}
                                            style={{
                                                display: 'flex',
                                                alignItems: 'center',
                                                gap: '10px',
                                                padding: '10px 20px',
                                                background: 'var(--bg-dark)',
                                                border: '1px solid var(--border)',
                                                borderRadius: '8px',
                                                color: 'var(--text-main)',
                                                fontSize: '0.85rem',
                                                fontWeight: '600',
                                                cursor: 'pointer',
                                                transition: '0.2s'
                                            }}
                                            onMouseOver={(e) => e.currentTarget.style.background = 'rgba(255,255,255,0.1)'}
                                            onMouseOut={(e) => e.currentTarget.style.background = 'rgba(255,255,255,0.05)'}
                                        >
                                            <svg width="18" height="18" viewBox="0 0 18 18">
                                                <path fill="#4285F4" d="M17.64 9.2c0-.637-.057-1.251-.164-1.84H9v3.481h4.844c-.209 1.125-.843 2.078-1.796 2.717v2.248h2.908c1.702-1.567 2.684-3.874 2.684-6.615z" />
                                                <path fill="#34A853" d="M9 18c2.43 0 4.467-.806 5.956-2.18l-2.908-2.248c-.806.54-1.836.86-3.048.86-2.344 0-4.328-1.584-5.036-3.711H.957v2.332C2.438 15.983 5.482 18 9 18z" />
                                                <path fill="#FBBC05" d="M3.964 10.719c-.18-.54-.282-1.117-.282-1.719s.102-1.179.282-1.719V4.949H.957C.347 6.169 0 7.548 0 9s.347 2.831.957 4.051l3.007-2.332z" />
                                                <path fill="#EA4335" d="M9 3.58c1.321 0 2.508.454 3.44 1.345l2.582-2.58C13.463.891 11.426 0 9 0 5.482 0 2.438 2.017.957 4.949L3.964 7.28c.708-2.127 2.692-3.711 5.036-3.711z" />
                                            </svg>
                                            LINK GOOGLE ACCOUNT
                                        </button>
                                    )}
                                </div>
                            </div>
                        </>
                    ) : (
                        <div style={{ width: '100%' }}>
                            {/* Rune Sub-Tabs */}
                            <div style={{
                                display: 'flex',
                                background: 'rgba(0,0,0,0.3)',
                                borderRadius: '12px',
                                padding: '4px',
                                marginBottom: '25px',
                                border: '1px solid var(--border)'
                            }}>
                                {['GATHERING', 'REFINING', 'CRAFTING', 'COMBAT'].map(t => (
                                    <button
                                        key={t}
                                        onClick={() => setActiveRuneTab(t)}
                                        style={{
                                            flex: 1,
                                            padding: '10px 5px',
                                            border: 'none',
                                            background: activeRuneTab === t ? 'var(--accent)' : 'transparent',
                                            color: activeRuneTab === t ? '#000' : '#888',
                                            borderRadius: '8px',
                                            cursor: 'pointer',
                                            fontSize: '0.65rem',
                                            fontWeight: '900',
                                            transition: '0.2s',
                                            textTransform: 'uppercase',
                                            letterSpacing: '1px'
                                        }}
                                    >
                                        {t.replace('GATHERING', 'GATHER')}
                                    </button>
                                ))}
                            </div>

                            {activeRuneTab === 'GATHERING' ? (
                                <>
                                    <h3 style={{
                                        color: 'var(--accent)',
                                        fontSize: '1.2rem',
                                        fontWeight: '900',
                                        letterSpacing: '2px',
                                        textTransform: 'uppercase',
                                        marginBottom: '25px',
                                        textAlign: 'center',
                                        borderBottom: '1px solid var(--border)',
                                        paddingBottom: '10px'
                                    }}>
                                        Gathering Runes
                                    </h3>

                                    <div style={{
                                        display: 'flex',
                                        flexDirection: 'column',
                                        gap: '30px'
                                    }}>
                                        {[
                                            { id: 'WOOD', label: 'Woodcutting', icon: <Axe size={16} /> },
                                            { id: 'ORE', label: 'Mining', icon: <Pickaxe size={16} /> },
                                            { id: 'HIDE', label: 'Skinning', icon: <Sword size={16} style={{ transform: 'rotate(45deg)' }} /> },
                                            { id: 'FIBER', label: 'Fiber', icon: <Scissors size={16} /> },
                                            { id: 'HERB', label: 'Herbalism', icon: <Apple size={16} /> },
                                            { id: 'FISH', label: 'Fishing', icon: <Anchor size={16} /> }
                                        ].map(category => (
                                            <div key={category.id} style={{
                                                background: 'rgba(255,255,255,0.03)',
                                                borderRadius: '16px',
                                                padding: '20px',
                                                border: '1px solid var(--border)'
                                            }}>
                                                <div style={{
                                                    display: 'flex',
                                                    alignItems: 'center',
                                                    gap: '10px',
                                                    marginBottom: '15px',
                                                    color: '#888',
                                                    fontSize: '0.75rem',
                                                    fontWeight: 'bold',
                                                    textTransform: 'uppercase',
                                                    letterSpacing: '1px'
                                                }}>
                                                    {category.icon} {category.label}
                                                </div>
                                                <div style={{
                                                    display: 'grid',
                                                    gridTemplateColumns: 'repeat(3, 1fr)',
                                                    gap: '15px'
                                                }}>
                                                    <EquipmentSlot
                                                        slot={`rune_${category.id}_XP`}
                                                        icon={<Zap size={20} />}
                                                        label="XP"
                                                        item={equipment[`rune_${category.id}_XP`]}
                                                        onClick={() => setSelectedSlot(`rune_${category.id}_XP`)}
                                                        onShowInfo={onShowInfo}
                                                    />
                                                    <EquipmentSlot
                                                        slot={`rune_${category.id}_COPY`}
                                                        icon={<Layers size={20} />}
                                                        label="DUPLIC."
                                                        item={equipment[`rune_${category.id}_COPY`]}
                                                        onClick={() => setSelectedSlot(`rune_${category.id}_COPY`)}
                                                        onShowInfo={onShowInfo}
                                                    />
                                                    <EquipmentSlot
                                                        slot={`rune_${category.id}_SPEED`}
                                                        icon={<Zap size={20} />}
                                                        label="AUTO-REF"
                                                        item={equipment[`rune_${category.id}_SPEED`]}
                                                        onClick={() => setSelectedSlot(`rune_${category.id}_SPEED`)}
                                                        onShowInfo={onShowInfo}
                                                    />
                                                </div>
                                            </div>
                                        ))}

                                        {/* Rune Buff Summary */}
                                        <RuneBuffSummary activeRuneBuffs={Object.fromEntries(
                                            Object.entries(activeRuneBuffs).filter(([act]) =>
                                                ['WOOD', 'ORE', 'HIDE', 'FIBER', 'HERB', 'FISH'].includes(act)
                                            )
                                        )} />
                                    </div>
                                </>
                            ) : activeRuneTab === 'REFINING' ? (
                                <>
                                    <h3 style={{
                                        color: 'var(--accent)',
                                        fontSize: '1.2rem',
                                        fontWeight: '900',
                                        letterSpacing: '2px',
                                        textTransform: 'uppercase',
                                        marginBottom: '25px',
                                        textAlign: 'center',
                                        borderBottom: '1px solid var(--border)',
                                        paddingBottom: '10px'
                                    }}>
                                        Refining Runes
                                    </h3>

                                    <div style={{
                                        display: 'flex',
                                        flexDirection: 'column',
                                        gap: '30px'
                                    }}>
                                        {[
                                            { id: 'METAL', label: 'Bars', icon: <Layers size={16} /> },
                                            { id: 'PLANK', label: 'Planks', icon: <Axe size={16} /> },
                                            { id: 'LEATHER', label: 'Leather', icon: <Sword size={16} style={{ transform: 'rotate(45deg)' }} /> },
                                            { id: 'CLOTH', label: 'Cloth', icon: <Scissors size={16} /> },
                                            { id: 'EXTRACT', label: 'Extracts', icon: <Apple size={16} /> }
                                        ].map(category => (
                                            <div key={category.id} style={{
                                                background: 'rgba(255,255,255,0.03)',
                                                borderRadius: '16px',
                                                padding: '20px',
                                                border: '1px solid var(--border)'
                                            }}>
                                                <div style={{
                                                    display: 'flex',
                                                    alignItems: 'center',
                                                    gap: '10px',
                                                    marginBottom: '15px',
                                                    color: '#888',
                                                    fontSize: '0.75rem',
                                                    fontWeight: 'bold',
                                                    textTransform: 'uppercase',
                                                    letterSpacing: '1px'
                                                }}>
                                                    {category.icon} {category.label}
                                                </div>
                                                <div style={{
                                                    display: 'grid',
                                                    gridTemplateColumns: 'repeat(3, 1fr)',
                                                    gap: '15px'
                                                }}>
                                                    <EquipmentSlot
                                                        slot={`rune_${category.id}_XP`}
                                                        icon={<Zap size={20} />}
                                                        label="XP"
                                                        item={equipment[`rune_${category.id}_XP`]}
                                                        onClick={() => setSelectedSlot(`rune_${category.id}_XP`)}
                                                        onShowInfo={onShowInfo}
                                                    />
                                                    <EquipmentSlot
                                                        slot={`rune_${category.id}_COPY`}
                                                        icon={<Layers size={20} />}
                                                        label="DUPLIC."
                                                        item={equipment[`rune_${category.id}_COPY`]}
                                                        onClick={() => setSelectedSlot(`rune_${category.id}_COPY`)}
                                                        onShowInfo={onShowInfo}
                                                    />
                                                    <EquipmentSlot
                                                        slot={`rune_${category.id}_EFF`}
                                                        icon={<Zap size={20} />}
                                                        label="EFFICIENCY"
                                                        item={equipment[`rune_${category.id}_EFF`]}
                                                        onClick={() => setSelectedSlot(`rune_${category.id}_EFF`)}
                                                        onShowInfo={onShowInfo}
                                                    />
                                                </div>
                                            </div>
                                        ))}

                                        {/* Rune Buff Summary */}
                                        <RuneBuffSummary activeRuneBuffs={Object.fromEntries(
                                            Object.entries(activeRuneBuffs).filter(([act]) =>
                                                ['METAL', 'PLANK', 'LEATHER', 'CLOTH', 'EXTRACT'].includes(act)
                                            )
                                        )} />
                                    </div>
                                </>
                            ) : activeRuneTab === 'CRAFTING' ? (
                                <>
                                    <h3 style={{
                                        color: 'var(--accent)',
                                        fontSize: '1.2rem',
                                        fontWeight: '900',
                                        letterSpacing: '2px',
                                        textTransform: 'uppercase',
                                        marginBottom: '25px',
                                        textAlign: 'center',
                                        borderBottom: '1px solid var(--border)',
                                        paddingBottom: '10px'
                                    }}>
                                        Crafting Runes
                                    </h3>

                                    <div style={{
                                        display: 'flex',
                                        flexDirection: 'column',
                                        gap: '30px'
                                    }}>
                                        {[
                                            { id: 'WARRIOR', label: 'Warrior', icon: <Sword size={16} /> },
                                            { id: 'HUNTER', label: 'Hunter', icon: <Target size={16} /> },
                                            { id: 'MAGE', label: 'Mage', icon: <Star size={16} /> },
                                            { id: 'TOOLS', label: 'Tools', icon: <Pickaxe size={16} /> },
                                            { id: 'COOKING', label: 'Cooking', icon: <Apple size={16} /> },
                                            { id: 'ALCHEMY', label: 'Alchemy', icon: <Zap size={16} /> }
                                        ].map(category => (
                                            <div key={category.id} style={{
                                                background: 'rgba(255,255,255,0.03)',
                                                borderRadius: '16px',
                                                padding: '20px',
                                                border: '1px solid var(--border)'
                                            }}>
                                                <div style={{
                                                    display: 'flex',
                                                    alignItems: 'center',
                                                    gap: '10px',
                                                    marginBottom: '15px',
                                                    color: '#888',
                                                    fontSize: '0.75rem',
                                                    fontWeight: 'bold',
                                                    textTransform: 'uppercase',
                                                    letterSpacing: '1px'
                                                }}>
                                                    {category.icon} {category.label}
                                                </div>
                                                <div style={{
                                                    display: 'grid',
                                                    gridTemplateColumns: 'repeat(3, 1fr)',
                                                    gap: '15px'
                                                }}>
                                                    <EquipmentSlot
                                                        slot={`rune_${category.id}_XP`}
                                                        icon={<Zap size={20} />}
                                                        label="XP"
                                                        item={equipment[`rune_${category.id}_XP`]}
                                                        onClick={() => setSelectedSlot(`rune_${category.id}_XP`)}
                                                        onShowInfo={onShowInfo}
                                                    />
                                                    <EquipmentSlot
                                                        slot={`rune_${category.id}_COPY`}
                                                        icon={<Layers size={20} />}
                                                        label="DUPLIC."
                                                        item={equipment[`rune_${category.id}_COPY`]}
                                                        onClick={() => setSelectedSlot(`rune_${category.id}_COPY`)}
                                                        onShowInfo={onShowInfo}
                                                    />
                                                    <EquipmentSlot
                                                        slot={`rune_${category.id}_EFF`}
                                                        icon={<Zap size={20} />}
                                                        label="EFFICIENCY"
                                                        item={equipment[`rune_${category.id}_EFF`]}
                                                        onClick={() => setSelectedSlot(`rune_${category.id}_EFF`)}
                                                        onShowInfo={onShowInfo}
                                                    />
                                                </div>
                                            </div>
                                        ))}

                                        {/* Rune Buff Summary */}
                                        <RuneBuffSummary activeRuneBuffs={Object.fromEntries(
                                            Object.entries(activeRuneBuffs).filter(([act]) =>
                                                ['WARRIOR', 'HUNTER', 'MAGE', 'TOOLS', 'COOKING', 'ALCHEMY'].includes(act)
                                            )
                                        )} />
                                    </div>
                                </>
                            ) : (
                                <div style={{
                                    display: 'flex',
                                    flexDirection: 'column',
                                    alignItems: 'center',
                                    justifyContent: 'center',
                                    padding: '60px 20px',
                                    textAlign: 'center',
                                    opacity: 0.6
                                }}>
                                    <div style={{
                                        width: '60px',
                                        height: '60px',
                                        background: 'rgba(255,255,255,0.05)',
                                        borderRadius: '50%',
                                        display: 'flex',
                                        alignItems: 'center',
                                        justifyContent: 'center',
                                        marginBottom: '15px',
                                        border: '1px dashed var(--border)'
                                    }}>
                                        <Zap size={30} color="var(--accent)" />
                                    </div>
                                    <h4 style={{ color: 'var(--text-main)', margin: '0 0 10px 0', textTransform: 'uppercase', letterSpacing: '1px' }}>
                                        {activeRuneTab} Runes
                                    </h4>
                                    <p style={{ color: 'var(--text-dim)', fontSize: '0.8rem', margin: 0 }}>
                                        Coming soon!
                                    </p>
                                </div>
                            )}
                        </div>
                    )}
                </div>
            </div>

            {selectedSlot && (
                <EquipmentSelectModal
                    slot={selectedSlot}
                    onClose={() => setSelectedSlot(null)}
                    currentItem={equipment[selectedSlot]}
                    inventory={gameState.state.inventory || {}}
                    onEquip={handleEquip}
                    onUnequip={handleUnequip}
                    onShowInfo={onShowInfo}
                />
            )}

            {breakdownModal && (
                <StatBreakdownModal
                    statType={breakdownModal.type}
                    value={typeof breakdownModal.value === 'object' ? breakdownModal.value.total : breakdownModal.value}
                    statId={typeof breakdownModal.value === 'object' ? breakdownModal.value.id : null}
                    stats={{ ...stats, skills }} // Pass skills for efficiency breakdown
                    equipment={gameState?.state?.equipment || {}}
                    membership={gameState?.state?.membership}
                    onClose={() => setBreakdownModal(null)}
                />
            )}

            {infoModal && (
                <div style={{
                    position: 'fixed',
                    top: 0, left: 0, right: 0, bottom: 0,
                    background: 'rgba(0,0,0,0.8)',
                    zIndex: 9999,
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    backdropFilter: 'blur(2px)'
                }} onClick={() => setInfoModal(null)}>
                    <div style={{
                        background: 'var(--bg-dark)',
                        border: '1px solid var(--border)',
                        borderRadius: '12px',
                        padding: '20px',
                        maxWidth: '80%',
                        boxShadow: '0 4px 20px rgba(0,0,0,0.5)'
                    }} onClick={e => e.stopPropagation()}>
                        <h3 style={{ color: 'var(--accent)', marginTop: 0 }}>{infoModal.title}</h3>
                        <p style={{ color: 'var(--text-main)', fontSize: '0.9rem', whiteSpace: 'pre-line' }}>{infoModal.desc}</p>
                        <button
                            onClick={() => setInfoModal(null)}
                            style={{
                                marginTop: '10px',
                                width: '100%',
                                padding: '8px',
                                background: 'var(--accent)',
                                border: 'none',
                                borderRadius: '6px',
                                fontWeight: 'bold',
                                cursor: 'pointer'
                            }}
                        >
                            Got it
                        </button>
                    </div>
                </div>
            )}
        </>
    );
};

const EfficiencyCard = ({ title, items, stats, onShowBreakdown }) => (
    <div style={{ background: 'rgba(0,0,0,0.1)', padding: '15px', borderRadius: '10px', border: '1px solid rgba(255,255,255,0.02)' }}>
        <div style={{ fontSize: '0.55rem', color: '#d4af37', fontWeight: '900', marginBottom: '10px', textTransform: 'uppercase', letterSpacing: '1px' }}>{title}</div>
        {items.map(item => (
            <div key={item.id}
                style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.65rem', marginBottom: '5px', opacity: 0.8, cursor: 'pointer' }}
                onClick={() => onShowBreakdown && onShowBreakdown(item.id, `+${(stats.efficiency[item.id] || 0).toFixed(1)}%`)}
            >
                <span style={{ color: '#888' }}>{item.label}</span>
                <span style={{ color: 'var(--text-main)', fontWeight: 'bold' }}>+{(stats.efficiency[item.id] || 0).toFixed(1)}% <Info size={10} color="#555" /></span>
            </div>
        ))}
    </div>
);

const EfficiencyRow = ({ label, value }) => (
    <div style={{ background: 'rgba(255,255,255,0.03)', padding: '5px 8px', borderRadius: '4px', display: 'flex', justifyContent: 'space-between', fontSize: '0.7rem', marginBottom: '4px' }}>
        <span style={{ color: '#888' }}>{label}:</span>
        <span style={{ color: '#d4af37', fontWeight: 'bold' }}>+{value}%</span>
    </div>
);

const StatRow = ({ label, value, color }) => (
    <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.85rem' }}>
        <span style={{ color: '#888' }}>{label}:</span>
        <span style={{ color, fontWeight: 'bold' }}>{value}</span>
    </div>
);

const RuneBuffSummary = ({ activeRuneBuffs }) => {
    if (Object.entries(activeRuneBuffs).length === 0) return null;

    return (
        <div style={{
            marginTop: '40px',
            padding: '20px',
            background: 'rgba(212, 175, 55, 0.05)',
            borderRadius: '16px',
            border: '1px solid rgba(212, 175, 55, 0.2)'
        }}>
            <h4 style={{
                color: 'var(--accent)',
                fontSize: '0.9rem',
                fontWeight: '900',
                letterSpacing: '1px',
                textTransform: 'uppercase',
                margin: '0 0 15px 0',
                display: 'flex',
                alignItems: 'center',
                gap: '8px'
            }}>
                <Zap size={16} fill="var(--accent)" /> Active Rune Bonus Summary
            </h4>
            <div style={{
                display: 'grid',
                gridTemplateColumns: 'repeat(auto-fill, minmax(140px, 1fr))',
                gap: '12px'
            }}>
                {Object.entries(activeRuneBuffs).map(([act, buffs]) => (
                    <div key={act} style={{
                        padding: '12px',
                        background: 'rgba(0,0,0,0.4)',
                        borderRadius: '10px',
                        border: '1px solid rgba(255,255,255,0.05)'
                    }}>
                        <div style={{
                            fontSize: '0.7rem',
                            color: '#888',
                            fontWeight: 'bold',
                            marginBottom: '8px',
                            textTransform: 'uppercase'
                        }}>
                            {act.replace('HERB', 'Herbalism')
                                .replace('HIDE', 'Skinning')
                                .replace('WOOD', 'Wood')
                                .replace('ORE', 'Ore')
                                .replace('FIBER', 'Fiber')
                                .replace('FISH', 'Fish')
                                .replace('METAL', 'Bars')
                                .replace('PLANK', 'Planks')
                                .replace('LEATHER', 'Leather')
                                .replace('CLOTH', 'Cloth')
                                .replace('EXTRACT', 'Extracts')
                                .replace('WARRIOR', 'Warrior Gear')
                                .replace('HUNTER', 'Hunter Gear')
                                .replace('MAGE', 'Mage Gear')
                                .replace('TOOLS', 'Tools')
                                .replace('COOKING', 'Cooking')
                                .replace('ALCHEMY', 'Alchemy')}
                        </div>
                        <div style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
                            {buffs.XP && (
                                <div style={{ fontSize: '0.75rem', color: '#fff', display: 'flex', justifyContent: 'space-between' }}>
                                    <span style={{ color: '#aaa' }}>XP:</span>
                                    <span style={{ color: 'var(--accent)', fontWeight: 'bold' }}>+{buffs.XP}%</span>
                                </div>
                            )}
                            {buffs.COPY && (
                                <div style={{ fontSize: '0.75rem', color: '#fff', display: 'flex', justifyContent: 'space-between' }}>
                                    <span style={{ color: '#aaa' }}>Duplication:</span>
                                    <span style={{ color: '#4caf50', fontWeight: 'bold' }}>+{buffs.COPY}%</span>
                                </div>
                            )}
                            {buffs.SPEED && (
                                <div style={{ fontSize: '0.75rem', color: '#fff', display: 'flex', justifyContent: 'space-between' }}>
                                    <span style={{ color: '#aaa' }}>Auto-Refine:</span>
                                    <span style={{ color: '#2196f3', fontWeight: 'bold' }}>+{buffs.SPEED}%</span>
                                </div>
                            )}
                            {buffs.EFF && (
                                <div style={{ fontSize: '0.75rem', color: '#fff', display: 'flex', justifyContent: 'space-between' }}>
                                    <span style={{ color: '#aaa' }}>Efficiency:</span>
                                    <span style={{ color: '#2196f3', fontWeight: 'bold' }}>+{buffs.EFF}%</span>
                                </div>
                            )}
                        </div>
                    </div>
                ))}
            </div>
        </div>
    );
};

export default ProfilePanel;
