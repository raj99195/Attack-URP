/**
 * ArcadeX SDK v3.0.0 - Unity WebGL Edition
 * Place this file in your WebGL Build folder (same as index.html)
 * https://playarcadex.in/sdk
 *
 * SETUP:
 *   arcade_init(gameId, gameName)
 *
 * SCORE:
 *   arcade_updateScore(score)
 *   arcade_gameOver(finalScore)
 *
 * ITEMS:
 *   arcade_defineItems(itemsJson)     -- register items on game load
 *   arcade_purchaseItem(itemId)       -- buy item with ARCADE/MSTC
 *   arcade_checkOwnership(itemId)     -- check if player owns item
 *
 * ACHIEVEMENTS:
 *   arcade_mintAchievement(id, name, rarity, screenshotDataUrl)
 *   arcade_mintMoment(label, screenshotDataUrl)
 *
 * EVENTS:
 *   arcade_recordGameTime(seconds)
 *   arcade_recordEvent(eventType, value)
 *
 * PLAYER:
 *   arcade_getPlayerProfile()
 *
 * UNITY CALLBACKS (SendMessage to "ArcadeManager"):
 *   OnTransactionSuccess(txHash)
 *   OnTransactionFailed(error)
 *   OnPurchaseSuccess(itemId)
 *   OnPurchaseFailed(error)
 *   OnOwnershipResult(json: {itemId, owned, balance})
 *   OnAchievementMinted(json: {tokenId, txHash})
 *   OnPlayerInfo(json: {address, balance})
 *   OnItemsRegistered(json: {gameId, count})
 */

(function (global) {
  "use strict";

  // ── Rarity config ──────────────────────────────────────────
  var RARITY = {
    COMMON:    { label: "Common",    color: "#9977CC" },
    RARE:      { label: "Rare",      color: "#00D4FF" },
    EPIC:      { label: "Epic",      color: "#7B2FFF" },
    LEGENDARY: { label: "Legendary", color: "#FFB700" },
  };

  // ── On-chain SVG fallback for achievements ─────────────────
  function generateAchievementSVG(opts) {
    var r = RARITY[opts.rarity] || RARITY.COMMON;
    var date = new Date(opts.timestamp || Date.now()).toLocaleDateString();
    return [
      '<svg xmlns="http://www.w3.org/2000/svg" width="400" height="400" viewBox="0 0 400 400">',
      '<defs><linearGradient id="bg" x1="0%" y1="0%" x2="100%" y2="100%">',
      '<stop offset="0%" style="stop-color:#08070f"/>',
      '<stop offset="100%" style="stop-color:#12102a"/>',
      '</linearGradient></defs>',
      '<rect width="400" height="400" fill="url(#bg)" rx="16"/>',
      '<rect x="2" y="2" width="396" height="396" fill="none" stroke="' + r.color + '" stroke-width="2" rx="14" opacity="0.6"/>',
      '<rect x="120" y="20" width="160" height="24" rx="12" fill="' + r.color + '" opacity="0.15"/>',
      '<text x="200" y="37" text-anchor="middle" font-family="monospace" font-size="11" fill="' + r.color + '" font-weight="bold">' + r.label.toUpperCase() + ' ACHIEVEMENT</text>',
      '<text x="200" y="130" text-anchor="middle" font-size="72">&#127942;</text>',
      '<text x="200" y="175" text-anchor="middle" font-family="Arial Black,sans-serif" font-size="18" fill="#ffffff" font-weight="900">' + (opts.name || "Achievement").toUpperCase() + '</text>',
      '<text x="200" y="200" text-anchor="middle" font-family="monospace" font-size="12" fill="' + r.color + '">' + (opts.gameName || "ArcadeX") + '</text>',
      '<rect x="100" y="220" width="200" height="50" rx="10" fill="rgba(123,47,255,0.1)" stroke="rgba(123,47,255,0.3)" stroke-width="1"/>',
      '<text x="200" y="242" text-anchor="middle" font-family="monospace" font-size="10" fill="#9977cc">SCORE ACHIEVED</text>',
      '<text x="200" y="262" text-anchor="middle" font-family="Arial Black,sans-serif" font-size="20" fill="#ffffff" font-weight="900">' + (opts.score || 0) + '</text>',
      '<text x="200" y="320" text-anchor="middle" font-family="monospace" font-size="10" fill="#5533aa">' + date + '</text>',
      '<rect x="130" y="358" width="140" height="26" rx="13" fill="rgba(123,47,255,0.15)" stroke="rgba(123,47,255,0.3)" stroke-width="1"/>',
      '<text x="192" y="376" text-anchor="middle" font-family="Arial Black,sans-serif" font-size="11" fill="#7B2FFF" font-weight="900">ARCADE</text>',
      '<text x="222" y="376" font-family="Arial Black,sans-serif" font-size="11" fill="#ffffff" font-weight="900">X</text>',
      '</svg>',
    ].join("");
  }

  // ── IPFS upload via Pinata ─────────────────────────────────
  // Creator sets their Pinata JWT via ArcadeSDK.init(id, { ipfsKey: "..." })
  async function uploadToIPFS(dataUrl, filename) {
    try {
      var res = await fetch(dataUrl);
      var blob = await res.blob();
      var formData = new FormData();
      formData.append("file", blob, filename || "upload.png");
      var uploadRes = await fetch("https://api.pinata.cloud/pinning/pinFileToIPFS", {
        method: "POST",
        headers: { Authorization: "Bearer " + (global._arcadeIPFSKey || "") },
        body: formData,
      });
      if (uploadRes.ok) {
        var data = await uploadRes.json();
        return "ipfs://" + data.IpfsHash;
      }
    } catch (e) {
      console.warn("[ArcadeSDK] IPFS upload failed, using base64 fallback:", e.message);
    }
    return dataUrl; // fallback: base64
  }

  // ── Core SDK object ────────────────────────────────────────
  var ArcadeSDK = {
    version:      "3.0.0",
    gameId:       "",
    gameName:     "",
    currentScore: 0,
    sessionStart: null,
    initialized:  false,
    debug:        false,
    playerAddress: null,
    _items:       [], // items registered via defineItems()
    _pauseStart:  null,

    // ── init ─────────────────────────────────────────────────
    init: function (gameId, options) {
      this.gameId      = gameId || "";
      this.gameName    = (options && options.gameName) || gameId || "ArcadeX Game";
      this.currentScore = 0;
      this.sessionStart = Date.now();
      this.initialized  = true;
      this.debug        = (options && options.debug) || false;
      if (options && options.ipfsKey) global._arcadeIPFSKey = options.ipfsKey;

      this._log("ArcadeX SDK v" + this.version + " initialized", { gameId: this.gameId });
      this._post({ type: "ARCADE_SDK_READY", gameId: this.gameId, engine: "unity", version: this.version });
      window.addEventListener("message", this._onMessage.bind(this));
      this._post({ type: "GET_PLAYER_INFO" });
      return this;
    },

    // ── Score ─────────────────────────────────────────────────
    updateScore: function (score) {
      this.currentScore = parseInt(score) || 0;
      this._post({ type: "SCORE_UPDATE", score: this.currentScore, gameId: this.gameId });
      this._log("Score:", this.currentScore);
    },

    gameOver: function (finalScore) {
      var score = finalScore !== undefined ? parseInt(finalScore) : this.currentScore;
      this.currentScore = score;
      // Auto record session time
      var elapsed = Math.floor((Date.now() - (this.sessionStart || Date.now())) / 1000);
      if (elapsed > 0) this.recordGameTime(elapsed);
      this._post({ type: "GAME_OVER", score: score, gameId: this.gameId });
      this._log("Game over:", score);
    },

    pause: function () {
      this._pauseStart = Date.now();
      this._post({ type: "GAME_PAUSED", gameId: this.gameId });
    },

    resume: function () {
      if (this._pauseStart) {
        this.sessionStart += (Date.now() - this._pauseStart);
        this._pauseStart = null;
      }
      this._post({ type: "GAME_RESUMED", gameId: this.gameId });
    },

    getScore: function () { return this.currentScore; },

    // ── defineItems ───────────────────────────────────────────
    // Call once on game load with all items the game supports.
    // Platform registers them on GameItems.sol contract.
    //
    // items: array of {
    //   id:    string  -- unique key e.g. "SHIELD", "SKIN_RED"
    //   name:  string  -- display name
    //   image: string  -- ipfs://Qm... (creator uploads to Pinata first)
    //   price: number  -- in ARCADE/MSTC (whole tokens, not wei)
    //   type:  string  -- "consumable" or "permanent"
    // }
    //
    // Example:
    //   ArcadeSDK.defineItems([
    //     { id: "SHIELD",   name: "Shield",    image: "ipfs://Qm...", price: 10,  type: "consumable" },
    //     { id: "SKIN_RED", name: "Red Skin",  image: "ipfs://Qm...", price: 100, type: "permanent"  },
    //   ]);
    defineItems: function (items) {
      if (!Array.isArray(items) || items.length === 0) {
        console.warn("[ArcadeSDK] defineItems: items array required");
        return;
      }
      // Validate each item
      var valid = items.filter(function (item) {
        if (!item.id || !item.name || !item.image || !item.price) {
          console.warn("[ArcadeSDK] defineItems: invalid item (missing id/name/image/price):", item);
          return false;
        }
        if (!item.image.startsWith("ipfs://")) {
          console.warn("[ArcadeSDK] defineItems: image must be ipfs://Qm... for item:", item.id);
          return false;
        }
        return true;
      });

      if (valid.length === 0) {
        console.warn("[ArcadeSDK] defineItems: no valid items found");
        return;
      }

      this._items = valid;
      this._log("defineItems:", valid.length, "items");

      // Post to platform -- GamePlay.jsx will call registerItem() on contract
      this._post({
        type:   "DEFINE_ITEMS",
        gameId: this.gameId,
        items:  valid.map(function (item) {
          return {
            id:    item.id,
            name:  item.name,
            image: item.image,
            price: parseInt(item.price) || 0,
            type:  item.type || "consumable",
          };
        }),
      });
    },

    // ── purchaseItem ──────────────────────────────────────────
    // Player buys an item -- platform shows wallet popup.
    // Result: OnPurchaseSuccess(itemId) or OnPurchaseFailed(error)
    //
    // itemId: must match an id from defineItems()
    purchaseItem: function (itemId) {
      if (!itemId) { console.warn("[ArcadeSDK] purchaseItem: itemId required"); return; }

      // Find item from registered list for display info
      var item = null;
      for (var i = 0; i < this._items.length; i++) {
        if (this._items[i].id === itemId) { item = this._items[i]; break; }
      }

      this._log("Purchase request:", itemId, item ? item.price + " tokens" : "(price from contract)");
      this._post({
        type:     "PURCHASE_ITEM",
        gameId:   this.gameId,
        itemId:   itemId,
        itemName: item ? item.name : itemId,
        // price comes from contract -- platform reads it from GameItems.sol
      });
      // Result via OnPurchaseSuccess / OnPurchaseFailed
    },

    // ── checkOwnership ────────────────────────────────────────
    // Check if player owns an item.
    // Result: OnOwnershipResult({itemId, owned, balance})
    checkOwnership: function (itemId) {
      if (!itemId) { console.warn("[ArcadeSDK] checkOwnership: itemId required"); return; }
      this._log("checkOwnership:", itemId);
      this._post({ type: "CHECK_OWNERSHIP", gameId: this.gameId, itemId: itemId });
    },

    // ── recordGameTime ────────────────────────────────────────
    recordGameTime: function (seconds) {
      if (!seconds || seconds <= 0) return;
      this._log("recordGameTime:", seconds, "seconds");
      this._post({ type: "RECORD_GAME_TIME", gameId: this.gameId, seconds: parseInt(seconds), timestamp: Date.now() });
    },

    // ── recordEvent ───────────────────────────────────────────
    // eventType: "kill", "win", "level_up", "boss_kill", etc.
    recordEvent: function (eventType, value) {
      this._log("recordEvent:", eventType, value);
      this._post({ type: "GAME_EVENT", gameId: this.gameId, eventType: eventType, value: parseInt(value) || 1, timestamp: Date.now() });
    },

    // ── mintAchievement ───────────────────────────────────────
    // screenshotDataUrl: base64 PNG from Unity screenshot
    //   -> SDK uploads to IPFS -> passes ipfs:// to contract
    //   -> if empty: contract uses on-chain SVG fallback
    // rarity: "COMMON" | "RARE" | "EPIC" | "LEGENDARY"
    mintAchievement: async function (achievementId, name, rarity, screenshotDataUrl) {
      this._log("mintAchievement:", achievementId, name, rarity);

      var imageURI = "";

      // Upload screenshot to IPFS if provided
      if (screenshotDataUrl && screenshotDataUrl.startsWith("data:")) {
        this._post({ type: "ACHIEVEMENT_MINTING", achievementId: achievementId, status: "uploading" });
        imageURI = await uploadToIPFS(screenshotDataUrl, "achievement_" + achievementId + ".png");
        // If upload failed and returned base64, clear it (contract will use SVG fallback)
        if (imageURI && !imageURI.startsWith("ipfs://")) {
          console.warn("[ArcadeSDK] IPFS upload failed - contract will use SVG fallback");
          imageURI = "";
        }
      }

      this._post({
        type:          "MINT_ACHIEVEMENT",
        gameId:        this.gameId,
        gameName:      this.gameName,
        achievementId: achievementId,
        name:          name || achievementId,
        imageURI:      imageURI,
        score:         this.currentScore,
        rarity:        (rarity || "COMMON").toUpperCase(),
      });
    },

    // ── mintMoment ────────────────────────────────────────────
    // screenshotDataUrl: REQUIRED for moments
    mintMoment: async function (label, screenshotDataUrl) {
      this._log("mintMoment:", label);

      if (!screenshotDataUrl) {
        console.warn("[ArcadeSDK] mintMoment: screenshotDataUrl required");
        if (typeof SendMessage === "function") {
          try { SendMessage("ArcadeManager", "OnTransactionFailed", "Screenshot required for moment NFT"); } catch (e) {}
        }
        return;
      }

      this._post({ type: "ACHIEVEMENT_MINTING", label: label, status: "uploading" });

      var imageURI = await uploadToIPFS(screenshotDataUrl, "moment_" + Date.now() + ".png");

      if (!imageURI || !imageURI.startsWith("ipfs://")) {
        console.warn("[ArcadeSDK] mintMoment: IPFS upload failed");
        if (typeof SendMessage === "function") {
          try { SendMessage("ArcadeManager", "OnTransactionFailed", "IPFS upload failed"); } catch (e) {}
        }
        return;
      }

      this._post({
        type:     "MINT_MOMENT",
        gameId:   this.gameId,
        gameName: this.gameName,
        label:    label,
        imageURI: imageURI,
        score:    this.currentScore,
      });
    },

    // ── getPlayerProfile ──────────────────────────────────────
    getPlayerProfile: function () {
      this._post({ type: "GET_PLAYER_INFO" });
    },

    // ── Message handler ───────────────────────────────────────
    _onMessage: function (e) {
      var d = e.data;
      if (!d || !d._platform) return;

      var sm = function (method, data) {
        if (typeof SendMessage === "function") {
          try { SendMessage("ArcadeManager", method, typeof data === "object" ? JSON.stringify(data) : String(data || "")); } catch (err) {}
        }
      };

      switch (d.type) {

        case "PLAYER_INFO":
          ArcadeSDK.playerAddress = d.player && d.player.address;
          ArcadeSDK._log("Player:", ArcadeSDK.playerAddress);
          sm("OnPlayerInfo", d.player || {});
          break;

        case "TRANSACTION_SUCCESS":
          ArcadeSDK._log("On-chain! txHash:", d.txHash);
          if (typeof ArcadeSDK.onSuccess === "function") ArcadeSDK.onSuccess(d.txHash);
          sm("OnTransactionSuccess", d.txHash);
          break;

        case "TRANSACTION_FAILED":
          console.warn("[ArcadeSDK] TX Failed:", d.error);
          if (typeof ArcadeSDK.onError === "function") ArcadeSDK.onError(d.error);
          sm("OnTransactionFailed", d.error);
          break;

        case "PURCHASE_SUCCESS":
          ArcadeSDK._log("Purchase success:", d.itemId);
          sm("OnPurchaseSuccess", d.itemId);
          break;

        case "PURCHASE_FAILED":
          console.warn("[ArcadeSDK] Purchase failed:", d.error);
          sm("OnPurchaseFailed", d.error);
          break;

        case "OWNERSHIP_RESULT":
          ArcadeSDK._log("Ownership:", d.itemId, d.owned, "balance:", d.balance);
          sm("OnOwnershipResult", { itemId: d.itemId, owned: d.owned, balance: d.balance || 0 });
          break;

        case "ACHIEVEMENT_MINTED":
          ArcadeSDK._log("Achievement minted! tokenId:", d.tokenId);
          sm("OnAchievementMinted", { tokenId: d.tokenId, txHash: d.txHash });
          break;

        case "ITEMS_REGISTERED":
          ArcadeSDK._log("Items registered on-chain:", d.count);
          sm("OnItemsRegistered", { gameId: d.gameId, count: d.count });
          break;
      }
    },

    // ── Internal post ─────────────────────────────────────────
    _post: function (data) {
      try {
        var msg = Object.assign({}, data, { _arcadex: true, version: this.version });
        if (window.parent && window.parent !== window) window.parent.postMessage(msg, "*");
        window.postMessage(msg, "*");
      } catch (e) { console.error("[ArcadeSDK] postMessage error:", e); }
    },

    _log: function () {
      if (this.debug) {
        var a = Array.prototype.slice.call(arguments);
        a.unshift("[ArcadeSDK v" + this.version + "]");
        console.log.apply(console, a);
      }
    },
  };

  global.ArcadeSDK = ArcadeSDK;

  // ── Unity C# Bridge Functions ──────────────────────────────
  // Called by ArcadeBridge.jslib from C# via DllImport

  // C#: [DllImport("__Internal")] static extern void arcade_init(string gameId, string gameName);
  global.arcade_init = function (gameIdPtr, gameNamePtr) {
    ArcadeSDK.init(
      gameIdPtr   ? UTF8ToString(gameIdPtr)   : "",
      { gameName: gameNamePtr ? UTF8ToString(gameNamePtr) : "" }
    );
  };

  // C#: [DllImport("__Internal")] static extern void arcade_updateScore(int score);
  global.arcade_updateScore = function (score) { ArcadeSDK.updateScore(score); };

  // C#: [DllImport("__Internal")] static extern void arcade_gameOver(int finalScore);
  global.arcade_gameOver = function (finalScore) { ArcadeSDK.gameOver(finalScore); };

  // C#: [DllImport("__Internal")] static extern void arcade_pause();
  global.arcade_pause  = function () { ArcadeSDK.pause(); };

  // C#: [DllImport("__Internal")] static extern void arcade_resume();
  global.arcade_resume = function () { ArcadeSDK.resume(); };

  // C#: [DllImport("__Internal")] static extern int arcade_getScore();
  global.arcade_getScore = function () { return ArcadeSDK.getScore(); };

  // C#: [DllImport("__Internal")] static extern void arcade_defineItems(string itemsJson);
  // itemsJson: JSON array string of items
  // Example: "[{\"id\":\"SHIELD\",\"name\":\"Shield\",\"image\":\"ipfs://Qm...\",\"price\":10,\"type\":\"consumable\"}]"
  global.arcade_defineItems = function (itemsJsonPtr) {
    try {
      var json = itemsJsonPtr ? UTF8ToString(itemsJsonPtr) : "[]";
      var items = JSON.parse(json);
      ArcadeSDK.defineItems(items);
    } catch (e) {
      console.error("[ArcadeSDK] arcade_defineItems parse error:", e.message);
    }
  };

  // C#: [DllImport("__Internal")] static extern void arcade_purchaseItem(string itemId);
  global.arcade_purchaseItem = function (itemIdPtr) {
    ArcadeSDK.purchaseItem(itemIdPtr ? UTF8ToString(itemIdPtr) : "");
  };

  // C#: [DllImport("__Internal")] static extern void arcade_checkOwnership(string itemId);
  global.arcade_checkOwnership = function (itemIdPtr) {
    ArcadeSDK.checkOwnership(itemIdPtr ? UTF8ToString(itemIdPtr) : "");
  };

  // C#: [DllImport("__Internal")] static extern void arcade_recordGameTime(int seconds);
  global.arcade_recordGameTime = function (seconds) { ArcadeSDK.recordGameTime(seconds); };

  // C#: [DllImport("__Internal")] static extern void arcade_recordEvent(string eventType, int value);
  global.arcade_recordEvent = function (eventTypePtr, value) {
    ArcadeSDK.recordEvent(eventTypePtr ? UTF8ToString(eventTypePtr) : "event", value);
  };

  // C#: [DllImport("__Internal")] static extern void arcade_mintAchievement(string id, string name, string rarity, string screenshotDataUrl);
  global.arcade_mintAchievement = function (idPtr, namePtr, rarityPtr, screenshotPtr) {
    ArcadeSDK.mintAchievement(
      idPtr       ? UTF8ToString(idPtr)       : "ACH_001",
      namePtr     ? UTF8ToString(namePtr)     : "Achievement",
      rarityPtr   ? UTF8ToString(rarityPtr)   : "COMMON",
      screenshotPtr ? UTF8ToString(screenshotPtr) : null
    );
  };

  // C#: [DllImport("__Internal")] static extern void arcade_mintMoment(string label, string screenshotDataUrl);
  global.arcade_mintMoment = function (labelPtr, screenshotPtr) {
    ArcadeSDK.mintMoment(
      labelPtr    ? UTF8ToString(labelPtr)    : "Epic Moment",
      screenshotPtr ? UTF8ToString(screenshotPtr) : null
    );
  };

  // C#: [DllImport("__Internal")] static extern void arcade_getPlayerProfile();
  global.arcade_getPlayerProfile = function () { ArcadeSDK.getPlayerProfile(); };

})(typeof window !== "undefined" ? window : this);
