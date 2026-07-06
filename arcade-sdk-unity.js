/**
 * ArcadeX SDK v4.0.0 - Unity WebGL Edition
 * Place this file in your WebGL Build folder (same as index.html), loaded
 * BEFORE the Unity loader script.
 *
 * Documentation: https://playarcadex.in/sdk
 *
 * SETUP:
 *   arcade_init(gameId, gameName)
 *
 * SCORE:
 *   arcade_updateScore(score)
 *   arcade_gameOver(finalScore)
 *
 * PURCHASES (web3):
 *   arcade_purchaseSkin(skinIndex, name, pinataCID, price)   -- pay + mint NFT
 *   arcade_purchasePowerUp(powerUpId, price)                 -- pay only, no NFT
 *
 * EVENTS:
 *   arcade_recordGameTime(seconds)
 *   arcade_recordEvent(eventType, value)
 *
 * PLAYER:
 *   arcade_getPlayerProfile()
 *
 * UNITY CALLBACKS (SendMessage to "ArcadeManager"):
 *   OnPurchaseSuccess(json: {kind, skinIndex|powerUpId, tokenId, txHash})
 *   OnPurchaseFailed(json: {kind, skinIndex|powerUpId, error})
 *   OnPlayerInfo(json: {address, balance})
 */

(function (global) {
  "use strict";

  var VERSION = "4.0.0";
  var _ready = false;

  // ── Core SDK object ────────────────────────────────────────
  var ArcadeSDK = {
    version: VERSION,
    gameId: "",
    gameName: "",
    currentScore: 0,
    sessionStart: null,
    initialized: false,
    debug: false,
    playerAddress: null,
    _pauseStart: null,

    // ── Logging helpers ────────────────────────────────────────
    _log: function () {
      if (this.debug) {
        var a = Array.prototype.slice.call(arguments);
        a.unshift("[ArcadeSDK v" + VERSION + "]");
        console.log.apply(console, a);
      }
    },
    _warn: function () {
      var a = Array.prototype.slice.call(arguments);
      a.unshift("[ArcadeSDK v" + VERSION + "]");
      console.warn.apply(console, a);
    },
    _requireReady: function (fnName) {
      if (!_ready) {
        this._warn(fnName + "() called before init() — call ArcadeSDK.init(gameId) first.");
        return false;
      }
      return true;
    },

    // ── init ─────────────────────────────────────────────────
    init: function (gameId, options) {
      this.gameId = gameId || "";
      this.gameName = (options && options.gameName) || gameId || "ArcadeX Game";
      this.currentScore = 0;
      this.sessionStart = Date.now();
      this.debug = (options && options.debug) || false;
      this.initialized = true;
      _ready = true;

      window.addEventListener("message", this._onMessage.bind(this));

      console.log(
        "%c ArcadeX SDK v" + VERSION + " ",
        "background:#7B2FFF;color:#fff;padding:4px 10px;border-radius:4px;font-weight:bold;"
      );
      console.log("[ArcadeSDK] Initialized — gameId:", this.gameId, "| gameName:", this.gameName);

      this._post({ type: "ARCADE_SDK_READY", gameId: this.gameId, engine: "unity", version: VERSION });
      this._post({ type: "GET_PLAYER_INFO" });
      return this;
    },

    // ── Score ─────────────────────────────────────────────────
    updateScore: function (score) {
      if (!this._requireReady("updateScore")) return;
      this.currentScore = parseInt(score) || 0;
      this._post({ type: "SCORE_UPDATE", score: this.currentScore, gameId: this.gameId });
      this._log("Score updated:", this.currentScore);
    },

    gameOver: function (finalScore) {
      if (!this._requireReady("gameOver")) return;
      var score = finalScore !== undefined ? parseInt(finalScore) : this.currentScore;
      this.currentScore = score;
      var elapsed = Math.floor((Date.now() - (this.sessionStart || Date.now())) / 1000);
      if (elapsed > 0) this.recordGameTime(elapsed);
      this._post({ type: "GAME_OVER", score: score, gameId: this.gameId });
      this._log("Game over — final score:", score);
    },

    pause: function () {
      if (!this._requireReady("pause")) return;
      this._pauseStart = Date.now();
      this._post({ type: "GAME_PAUSED", gameId: this.gameId });
    },

    resume: function () {
      if (!this._requireReady("resume")) return;
      if (this._pauseStart) {
        this.sessionStart += (Date.now() - this._pauseStart);
        this._pauseStart = null;
      }
      this._post({ type: "GAME_RESUMED", gameId: this.gameId });
    },

    getScore: function () { return this.currentScore; },
    isReady: function () { return _ready; },

    // ── purchaseSkin ──────────────────────────────────────────
    // Pay + mint an NFT for a permanent skin/character. No registration
    // step needed — the game supplies all item data on every call.
    //
    //   skinIndex : number  -- unique index for this skin (e.g. 0, 1, 2...)
    //   name      : string  -- display name (e.g. "Batman")
    //   pinataCID : string  -- IPFS CID or full "ipfs://..." URI of the skin image
    //   price     : number  -- price in ARCADE/MSTC (whole tokens, not wei)
    //
    // Result: OnPurchaseSuccess({kind:"skin", skinIndex, tokenId, txHash})
    //      or OnPurchaseFailed({kind:"skin", skinIndex, error})
    purchaseSkin: function (skinIndex, name, pinataCID, price) {
      if (!this._requireReady("purchaseSkin")) return;
      if (skinIndex === undefined || skinIndex === null || !name || !pinataCID) {
        this._warn("purchaseSkin: skinIndex, name and pinataCID are required");
        return;
      }
      var imageURI = String(pinataCID).indexOf("ipfs://") === 0 ? pinataCID : "ipfs://" + pinataCID;
      this._log("purchaseSkin:", skinIndex, name, "| price:", price);
      this._post({
        type: "PURCHASE_SKIN",
        gameId: this.gameId,
        skinIndex: skinIndex,
        name: name,
        imageURI: imageURI,
        price: parseInt(price) || 0,
      });
    },

    // ── purchasePowerUp ────────────────────────────────────────
    // Pay only, no NFT minted. Unlock/ownership state is tracked entirely
    // on the game (Unity) side via PlayerPrefs or similar.
    //
    //   powerUpId : string  -- unique identifier (e.g. "SCALE_BOOST")
    //   price     : number  -- price in ARCADE/MSTC (whole tokens, not wei)
    //
    // Result: OnPurchaseSuccess({kind:"powerup", powerUpId, txHash})
    //      or OnPurchaseFailed({kind:"powerup", powerUpId, error})
    purchasePowerUp: function (powerUpId, price) {
      if (!this._requireReady("purchasePowerUp")) return;
      if (!powerUpId) {
        this._warn("purchasePowerUp: powerUpId is required");
        return;
      }
      this._log("purchasePowerUp:", powerUpId, "| price:", price);
      this._post({
        type: "PURCHASE_POWERUP",
        gameId: this.gameId,
        powerUpId: powerUpId,
        price: parseInt(price) || 0,
      });
    },

    // ── recordGameTime ────────────────────────────────────────
    recordGameTime: function (seconds) {
      if (!this._requireReady("recordGameTime")) return;
      if (!seconds || seconds <= 0) return;
      this._post({ type: "RECORD_GAME_TIME", gameId: this.gameId, seconds: parseInt(seconds), timestamp: Date.now() });
      this._log("recordGameTime:", seconds, "seconds");
    },

    // ── recordEvent ───────────────────────────────────────────
    recordEvent: function (eventType, value) {
      if (!this._requireReady("recordEvent")) return;
      this._post({ type: "GAME_EVENT", gameId: this.gameId, eventType: eventType, value: parseInt(value) || 1, timestamp: Date.now() });
      this._log("recordEvent:", eventType, value);
    },

    // ── getPlayerProfile ──────────────────────────────────────
    getPlayerProfile: function () {
      if (!this._requireReady("getPlayerProfile")) return;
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
          ArcadeSDK._log("Player connected:", ArcadeSDK.playerAddress);
          sm("OnPlayerInfo", d.player || {});
          break;

        case "TRANSACTION_SUCCESS":
          ArcadeSDK._log("Score submitted on-chain — tx:", d.txHash);
          sm("OnTransactionSuccess", d.txHash || "");
          break;

        case "TRANSACTION_FAILED":
          ArcadeSDK._warn("Score submission failed:", d.error);
          sm("OnTransactionFailed", d.error || "");
          break;

        case "PURCHASE_SUCCESS":
          ArcadeSDK._log("Purchase success:", d.kind, d.skinIndex !== undefined ? d.skinIndex : d.powerUpId, "| tx:", d.txHash);
          sm("OnPurchaseSuccess", { kind: d.kind, skinIndex: d.skinIndex, powerUpId: d.powerUpId, tokenId: d.tokenId, txHash: d.txHash });
          break;

        case "PURCHASE_FAILED":
          ArcadeSDK._warn("Purchase failed:", d.kind, d.skinIndex !== undefined ? d.skinIndex : d.powerUpId, "|", d.error);
          sm("OnPurchaseFailed", { kind: d.kind, skinIndex: d.skinIndex, powerUpId: d.powerUpId, error: d.error });
          break;
      }
    },

    // ── Internal post ─────────────────────────────────────────
    _post: function (data) {
      try {
        var msg = Object.assign({}, data, { _arcadex: true, version: VERSION });
        if (window.parent && window.parent !== window) window.parent.postMessage(msg, "*");
        window.postMessage(msg, "*");
      } catch (e) {
        console.error("[ArcadeSDK] postMessage error:", e);
      }
    },
  };

  global.ArcadeSDK = ArcadeSDK;

  // ── Unity C# Bridge Functions ──────────────────────────────
  // Called by ArcadeBridge.jslib from C# via DllImport

  global.arcade_init = function (gameIdPtr, gameNamePtr) {
    ArcadeSDK.init(
      gameIdPtr ? UTF8ToString(gameIdPtr) : "",
      { gameName: gameNamePtr ? UTF8ToString(gameNamePtr) : "" }
    );
  };

  global.arcade_updateScore = function (score) { ArcadeSDK.updateScore(score); };
  global.arcade_gameOver    = function (finalScore) { ArcadeSDK.gameOver(finalScore); };
  global.arcade_pause       = function () { ArcadeSDK.pause(); };
  global.arcade_resume      = function () { ArcadeSDK.resume(); };
  global.arcade_getScore    = function () { return ArcadeSDK.getScore(); };
  global.arcade_isReady     = function () { return ArcadeSDK.isReady(); };

  global.arcade_purchaseSkin = function (skinIndexNum, namePtr, cidPtr, price) {
    ArcadeSDK.purchaseSkin(
      skinIndexNum,
      namePtr ? UTF8ToString(namePtr) : "",
      cidPtr ? UTF8ToString(cidPtr) : "",
      price
    );
  };

  global.arcade_purchasePowerUp = function (powerUpIdPtr, price) {
    ArcadeSDK.purchasePowerUp(
      powerUpIdPtr ? UTF8ToString(powerUpIdPtr) : "",
      price
    );
  };

  global.arcade_recordGameTime = function (seconds) { ArcadeSDK.recordGameTime(seconds); };

  global.arcade_recordEvent = function (eventTypePtr, value) {
    ArcadeSDK.recordEvent(eventTypePtr ? UTF8ToString(eventTypePtr) : "event", value);
  };

  global.arcade_getPlayerProfile = function () { ArcadeSDK.getPlayerProfile(); };

})(typeof window !== "undefined" ? window : this);