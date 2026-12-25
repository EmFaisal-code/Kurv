/**
 * Minimal clean-room CSInterface wrapper for After Effects CEP panels.
 */
(function (global) {
  function CSInterfaceLite() {
    this._cep = global.__adobe_cep__ || null;
  }

  CSInterfaceLite.prototype.isAvailable = function () {
    return Boolean(this._cep);
  };

  CSInterfaceLite.prototype.evalScript = function (script) {
    return new Promise((resolve) => {
      if (!this._cep || typeof this._cep.evalScript !== "function") {
        resolve(JSON.stringify({ ok: false, offline: true, error: "CEP runtime not attached" }));
        return;
      }
      this._cep.evalScript(script, function (res) {
        resolve(res);
      });
    });
  };

  CSInterfaceLite.prototype.getExtensionPath = function () {
    if (!this._cep || typeof this._cep.getSystemPath !== "function") return "";
    return this._cep.getSystemPath("extension") || "";
  };

  CSInterfaceLite.prototype.dispatchEvent = function (type, data) {
    if (!this._cep || typeof this._cep.dispatchEvent !== "function") return false;
    try {
      var appId = "AEFT";
      var extId = "com.kurv.panel.main";
      try {
        if (typeof this._cep.getHostEnvironment === "function") {
          var env = JSON.parse(this._cep.getHostEnvironment());
          if (env && env.appId) appId = env.appId;
        }
      } catch (_) {}
      try {
        if (typeof this._cep.getExtensionId === "function") {
          var eid = this._cep.getExtensionId();
          if (eid) extId = eid;
        }
      } catch (_) {}

      var payload = typeof data === "string" ? data : JSON.stringify(data || {});
      var ev = null;
      if (typeof global.CSEvent === "function") {
        ev = new global.CSEvent(type, "APPLICATION", appId, extId);
        ev.data = payload;
      } else {
        ev = {
          type: type,
          scope: "APPLICATION",
          appId: appId,
          extensionId: extId,
          data: payload,
        };
      }
      this._cep.dispatchEvent(ev);
      return true;
    } catch (_) {
      return false;
    }
  };

  CSInterfaceLite.prototype.addEventListener = function (type, listener) {
    if (!this._cep || typeof this._cep.addEventListener !== "function") return false;
    try {
      this._cep.addEventListener(type, listener);
      return true;
    } catch (_) {
      return false;
    }
  };

  CSInterfaceLite.prototype.removeEventListener = function (type, listener) {
    if (!this._cep || typeof this._cep.removeEventListener !== "function") return false;
    try {
      this._cep.removeEventListener(type, listener);
      return true;
    } catch (_) {
      return false;
    }
  };

  CSInterfaceLite.prototype.requestOpenExtension = function (extensionId, params) {
    if (!this._cep || typeof this._cep.requestOpenExtension !== "function") return false;
    try {
      this._cep.requestOpenExtension(extensionId, params || "");
      return true;
    } catch (_) {
      return false;
    }
  };

  global.CSInterfaceLite = CSInterfaceLite;
})(window);
