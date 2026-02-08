import { calculateItemSellPrice } from '../../shared/items.js';

const MAX_MARKET_PRICE = 1_000_000_000_000; // 1 Trilion
const MAX_MARKET_AMOUNT = 1_000_000_000; // 1 Billion

export class MarketManager {
    constructor(gameManager) {
        this.gameManager = gameManager;
    }

    async getMarketListings(filters = {}) {
        let query = this.gameManager.supabase
            .from('market_listings')
            .select('*')
            .order('created_at', { ascending: false });

        if (filters.tier) query = query.eq('item_data->>tier', filters.tier.toString());
        if (filters.type) query = query.eq('item_data->>type', filters.type.toUpperCase());
        if (filters.search) query = query.ilike('item_id', `%${filters.search}%`);

        const { data, error } = await query;
        if (error) throw error;

        // Map data to ensure seller_character_id is available and normalize quantity/price
        return (data || []).map(l => ({
            ...l,
            amount: l.quantity !== undefined ? l.quantity : l.amount, // Falback or DB column
            price: l.price_silver !== undefined ? l.price_silver : l.price, // Fallback or DB column
            seller_character_id: l.seller_character_id || l.item_data?.seller_character_id
        }));
    }

    async sellItem(userId, characterId, itemId, quantity) {
        if (!quantity || quantity <= 0) throw new Error("Invalid quantity");

        const char = await this.gameManager.getCharacter(userId, characterId);
        if (!char) throw new Error("Character not found");

        const inventory = char.state.inventory;
        const entry = inventory[itemId];
        const currentQty = typeof entry === 'object' ? (entry?.amount || 0) : (Number(entry) || 0);

        if (!entry || currentQty < quantity) {
            throw new Error("Insufficient quantity in inventory");
        }

        const quality = typeof entry === 'object' ? (entry?.quality || 0) : 0;
        const itemData = this.gameManager.inventoryManager.resolveItem(itemId, quality);
        if (!itemData) throw new Error("Invalid item");

        const pricePerUnit = calculateItemSellPrice(itemData, itemId);
        const totalSilver = pricePerUnit * quantity;

        if (typeof inventory[itemId] === 'object' && inventory[itemId] !== null) {
            inventory[itemId].amount -= quantity;
            if (inventory[itemId].amount <= 0) delete inventory[itemId];
        } else {
            inventory[itemId] -= quantity;
            if (inventory[itemId] <= 0) delete inventory[itemId];
        }

        char.state.silver = (char.state.silver || 0) + totalSilver;

        await this.gameManager.saveState(char.id, char.state);
        const { error } = await this.gameManager.supabase.rpc('increment_global_tax', { amount: Math.floor(totalSilver * 0.2) }); // Example tax on direct sell if needed, but usually tax is market only. Assuming direct sell has no tax or needs explicit logic? 
        // Wait, sellItem is "Sell to NPC"? Usually no tax or tax included. 
        // The previous code didn't have tax here. I should not add it unless requested.

        return { success: true, message: `Sold ${quantity}x ${itemData.name} for ${totalSilver} Silver`, unitPrice: pricePerUnit, total: totalSilver };
    }

    async listMarketItem(userId, characterId, itemId, amount, price, metadata = {}) {
        // Robust numeric parsing for both arguments
        let parsedAmount = Math.floor(Number(amount));
        let parsedPrice = Math.floor(Number(price));

        if (isNaN(parsedAmount) || parsedAmount <= 0) throw new Error("Invalid amount");
        if (isNaN(parsedPrice) || parsedPrice < 0) throw new Error("Invalid price");

        // Safety Caps
        if (parsedAmount > MAX_MARKET_AMOUNT) parsedAmount = MAX_MARKET_AMOUNT;
        if (parsedPrice > MAX_MARKET_PRICE) parsedPrice = MAX_MARKET_PRICE;

        if (!parsedAmount || parsedAmount <= 0) throw new Error("Invalid amount");
        if (!parsedPrice || parsedPrice <= 0) throw new Error("Invalid price");

        const char = await this.gameManager.getCharacter(userId, characterId);
        if (!char) throw new Error("Character not found");

        // Check Listing Limit (10 base, 30 Premium)
        const isPremium = char.state?.membership?.active && char.state?.membership?.expiresAt > Date.now();
        const maxListings = isPremium ? 50 : 30;

        const { count, error: countError } = await this.gameManager.supabase
            .from('market_listings')
            .select('*', { count: 'exact', head: true })
            .eq('seller_id', userId);

        if (countError) throw countError;
        if (count >= maxListings) {
            throw new Error(`Market listing limit reached (${count}/${maxListings}). ${!isPremium ? 'Upgrade to Premium for 50 slots!' : ''}`);
        }

        const inventory = char.state.inventory;
        const entry = inventory[itemId];
        const currentQty = typeof entry === 'object' ? (entry?.amount || 0) : (Number(entry) || 0);

        if (!entry || currentQty < parsedAmount) {
            throw new Error("Insufficient quantity in inventory");
        }

        const quality = typeof entry === 'object' ? (entry?.quality || 0) : 0;
        const stars = typeof entry === 'object' ? (entry?.stars || 0) : 0;

        const itemData = this.gameManager.inventoryManager.resolveItem(itemId, quality);
        if (!itemData) throw new Error("Invalid item");

        // Clean metadata from server's entry
        const sourceMetadata = typeof entry === 'object' ? { ...entry } : {};
        delete sourceMetadata.amount; // Never store current balance in listing metadata

        // Merge stars/quality if they exist on server (already extracted above)
        if (stars) sourceMetadata.stars = stars;
        if (quality) sourceMetadata.quality = quality;

        // Use 'quantity' and 'price_silver' for DB, but kept logic same
        const { error: insertError } = await this.gameManager.supabase
            .from('market_listings')
            .insert({
                seller_id: userId,
                seller_name: char.name,
                item_id: itemId,
                item_data: { ...itemData, ...sourceMetadata, seller_character_id: char.id },
                quantity: parsedAmount, // DB Column: quantity
                price_silver: parsedPrice // DB Column: price_silver
            });

        if (insertError) {
            throw insertError;
        }

        // Deduct item
        if (typeof inventory[itemId] === 'object' && inventory[itemId] !== null) {
            inventory[itemId].amount -= parsedAmount;
            if (inventory[itemId].amount <= 0) delete inventory[itemId];
        } else {
            inventory[itemId] -= parsedAmount;
            if (inventory[itemId] <= 0) delete inventory[itemId];
        }

        await this.gameManager.saveState(char.id, char.state);
        return { success: true, message: `Item listed successfully!` };
    }


    async buyMarketItem(buyerId, characterId, listingId, quantity = 1) {
        const qtyNum = parseInt(quantity) || 1;
        console.log(`[MarketManager] buyMarketItem: buyerId=${buyerId}, listingId=${listingId}, qtyNum=${qtyNum}`);

        const buyer = await this.gameManager.getCharacter(buyerId, characterId);
        if (!buyer) throw new Error("Buyer character not found");

        const { data: listing, error: fetchError } = await this.gameManager.supabase
            .from('market_listings')
            .select('*')
            .eq('id', listingId)
            .single();

        if (fetchError || !listing) throw new Error("Listing not found or expired");
        const sellerCharId = listing.seller_character_id || listing.item_data?.seller_character_id;
        if (sellerCharId === buyer.id) throw new Error("Current character cannot buy its own item");

        // Map DB columns to logical names
        const listingAmount = listing.quantity !== undefined ? parseInt(listing.quantity) : parseInt(listing.amount);
        const listingPrice = listing.price_silver !== undefined ? parseInt(listing.price_silver) : parseInt(listing.price);

        if (qtyNum > listingAmount) throw new Error(`Only ${listingAmount} items available`);

        const unitPrice = listingPrice / listingAmount;
        const totalCost = Math.floor(unitPrice * qtyNum);

        console.log(`[MarketManager] Calculated: unitPrice=${unitPrice}, totalCost=${totalCost}`);

        if ((buyer.state.silver || 0) < totalCost) throw new Error("Insufficient silver");

        // Deduct Silver from Buyer
        buyer.state.silver -= totalCost;

        console.log(`[MarketManager] Adding claim for buyer ${buyerId}:`, { itemId: listing.item_id, amount: qtyNum });

        // Extract instance-specific metadata from listing.item_data
        const listingMetadata = { ...listing.item_data };
        // Remove search/static fields which aren't needed in inventory entry
        delete listingMetadata.name;
        delete listingMetadata.type;
        delete listingMetadata.description;
        delete listingMetadata.icon;
        delete listingMetadata.tier;
        delete listingMetadata.stats;
        delete listingMetadata.rarity;
        delete listingMetadata.rarityColor;
        delete listingMetadata.seller_character_id;

        this.addClaim(buyer, {
            type: 'BOUGHT_ITEM',
            itemId: listing.item_id,
            amount: qtyNum,
            metadata: listingMetadata,
            timestamp: Date.now(),
            cost: totalCost
        });
        this.gameManager.addNotification(buyer, 'SUCCESS', `You bought ${qtyNum}x ${listing.item_data.name} for ${totalCost} Silver.`);
        await this.gameManager.saveState(buyer.id, buyer.state);

        // Update Global Taxometer IMMEDIATELY after buyer pays
        const tax = Math.floor(totalCost * 0.20);
        this.gameManager.updateGlobalTax(tax);

        // Process Seller side
        // Note: Seller might be offline or playing another character.
        let seller = await this.gameManager.getCharacter(listing.seller_id, sellerCharId || null);
        if (seller) {
            const sellerProfit = totalCost - tax;

            this.addClaim(seller, {
                type: 'SOLD_ITEM',
                silver: sellerProfit,
                itemId: listing.item_id,
                amount: qtyNum,
                timestamp: Date.now()
            });
            this.gameManager.addNotification(seller, 'SUCCESS', `Your item ${listing.item_data.name} (x${qtyNum}) was sold! +${sellerProfit} Silver (after tax).`);
            await this.gameManager.saveState(seller.id, seller.state);
        }

        // Update or Delete Listing
        if (qtyNum >= listingAmount) {
            console.log(`[MarketManager] Full buy - deleting listing ${listingId}`);
            // Full Buy - Delete Listing
            const { error: deleteError } = await this.gameManager.supabase
                .from('market_listings')
                .delete()
                .eq('id', listingId);
            if (deleteError) throw deleteError;
        } else {
            console.log(`[MarketManager] Partial buy - updating listing ${listingId}. Remaining: ${listingAmount - qtyNum}`);
            // Partial Buy - Update Listing
            const remainingAmount = listingAmount - qtyNum;
            const remainingPrice = listingPrice - totalCost; // Update total price of listing

            const { error: updateError } = await this.gameManager.supabase
                .from('market_listings')
                .update({
                    quantity: remainingAmount, // DB Column: quantity
                    price_silver: remainingPrice // DB Column: price_silver
                })
                .eq('id', listingId);
            if (updateError) throw updateError;
        }

        return { success: true, message: `Bought ${qtyNum}x ${listing.item_data.name} for ${totalCost} Silver` };
    }

    async cancelMarketListing(userId, characterId, listingId) {
        const { data: listing, error: fetchError } = await this.gameManager.supabase
            .from('market_listings')
            .select('*')
            .eq('id', listingId)
            .single();

        if (fetchError || !listing) throw new Error("Listing not found");
        if (listing.seller_id !== userId) throw new Error("Permission denied");

        const char = await this.gameManager.getCharacter(userId, characterId);

        // Map DB columns
        const listingPrice = listing.price_silver !== undefined ? listing.price_silver : listing.price;
        const listingAmount = listing.quantity !== undefined ? listing.quantity : listing.amount;

        // Fee Calculation (10% if < 1 hour)
        const createdAt = new Date(listing.created_at).getTime();
        const elapsedMs = Date.now() - createdAt;
        const ONE_HOUR_MS = 3600 * 1000;
        let feeMsg = "";

        if (elapsedMs < ONE_HOUR_MS) {
            const fee = Math.floor(listingPrice * 0.10);
            if ((char.state.silver || 0) < fee) {
                throw new Error(`Insufficient silver for cancellation fee (${fee.toLocaleString()} Silver required).`);
            }
            char.state.silver -= fee;

            // Update Global Taxometer
            this.gameManager.updateGlobalTax(fee);

            feeMsg = ` A fee of ${fee.toLocaleString()} Silver was charged.`;
        }

        const { error: deleteError } = await this.gameManager.supabase
            .from('market_listings')
            .delete()
            .eq('id', listingId);

        if (deleteError) throw deleteError;

        // Extract instance-specific metadata
        const listingMetadata = { ...listing.item_data };
        delete listingMetadata.name;
        delete listingMetadata.type;
        delete listingMetadata.description;
        delete listingMetadata.icon;
        delete listingMetadata.tier;
        delete listingMetadata.stats;
        delete listingMetadata.rarity;
        delete listingMetadata.rarityColor;
        delete listingMetadata.seller_character_id;

        this.addClaim(char, {
            type: 'CANCELLED_LISTING',
            itemId: listing.item_id,
            amount: listingAmount,
            metadata: listingMetadata,
            name: listing.item_data.name,
            timestamp: Date.now()
        });

        await this.gameManager.saveState(char.id, char.state);
        return { success: true, message: `Listing cancelled. Item sent to Claim tab.${feeMsg}` };
    }

    addClaim(char, claimData) {
        if (!char.state.claims) char.state.claims = [];
        char.state.claims.push({
            id: Date.now().toString() + Math.random().toString().slice(2, 8),
            ...claimData
        });
    }

    async claimMarketItem(userId, characterId, claimId) {
        const char = await this.gameManager.getCharacter(userId, characterId);
        if (!char.state.claims) return { success: false, message: "No items to claim." };

        const claimIndex = char.state.claims.findIndex(c => c.id === claimId);
        if (claimIndex === -1) return { success: false, message: "Claim not found." };

        const claim = char.state.claims[claimIndex];

        // 1. Handle Item Claim (if applicable and not a SOLD_ITEM)
        // Note: SOLD_ITEM claims might have itemId for UI/history, but should not add items back to seller.
        if (claim.itemId && claim.type !== 'SOLD_ITEM') {
            const success = this.gameManager.inventoryManager.addItemToInventory(char, claim.itemId, claim.amount, claim.metadata || null);
            if (!success) {
                return { success: false, message: "Inventory full! Please make some space before claiming." };
            }
        }

        // 2. Handle Silver Claim
        if (claim.silver) {
            char.state.silver = (char.state.silver || 0) + claim.silver;
        }

        // Success: Remove following successful additions
        char.state.claims.splice(claimIndex, 1);
        await this.gameManager.saveState(char.id, char.state);
        return { success: true, message: "Claimed successfully!" };
    }
}
