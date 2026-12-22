// PadSpan HA — BLE Room-Presence Tracking for Home Assistant
// Copyright (C) 2026 Garry Broeckling
// Licensed under the GNU General Public License v3.0
// See LICENSE file or https://www.gnu.org/licenses/gpl-3.0.html
//
// The phones with the Home Assistant Companion app, each with Track this phone or Stop tracking: Settings →
// Phone Tracking. The Overview held two copies of this card, one for Basic and one for Advanced, and a setup
// does not belong on a Live page (T0389). This is the Advanced copy, the fuller one.

// The iPhone setup path (#69): an iPhone's row is told about its key, never the Android-only BLE Transmitter, and
// its Setup opens the key reader's steps (iphoneRowButton); with iphone_irk_guide on, the card's own lines say so too.
// keyFields and linkKey: a key saved from a row gets a name and a person, as every save does.
// If it can't load, the card goes on as it always was (the guide reads as off).
// transmitterAdvice: an Android phone's row says when its BLE Transmitter is set too weak.
const { iphoneGuideOn, isApplePhone, iphoneRowMeta, iphoneRowButton, iphoneKeyHelp, keyFields, linkKey, linkFailedText, irkAdd, noPhonesText, helpNoteText, transmitterAdvice } =
  await import(`./iphone_irk.js${new URL(import.meta.url).search}`)
    .catch(() => ({ iphoneGuideOn: () => false, isApplePhone: () => false, iphoneRowMeta: () => "", iphoneRowButton: (c, p, b) => b,
                    iphoneKeyHelp: () => "", keyFields: null, linkKey: async () => [], linkFailedText: () => "", irkAdd: null,
                    noPhonesText: () => "", helpNoteText: () => "", transmitterAdvice: () => "" }));
const { t } = await import(`./i18n.js${new URL(import.meta.url).search}`);
const { ask, tell } = await import(`./ask.js${new URL(import.meta.url).search}`);

// A key typed on an Apple row: its name and whose it is, saved and linked as every save is, and tied to this phone
// (irk_add device_id) so its row reads tracked by its key, and followed on the map. Any other row saves exactly as it
// always did. The usage report counts the save under "overview", the name that the report holds for this card.
function _rowKeyFields(ctx, phone) {
  if (!keyFields || !irkAdd || !isApplePhone(phone)) return null;
  const f = keyFields(ctx, { name: phone.device_name || "", person: phone.person || "", style: "font-size:10px;padding:2px 6px" });
  f.node.style.display = "none";
  return f;
}
async function _rowKeySave(ctx, phone, f, irk, force, tie = false) {
  const name = f.name() || phone.device_name || "Phone";
  const r = await irkAdd(ctx, { name, irk_hex: irk, force, follow: true,
    ...(phone.device_id ? { device_id: phone.device_id, ...(tie ? { tie: true } : {}) } : {}) });
  return r && r.canonical_id ? linkFailedText(await linkKey(ctx, r.canonical_id, name, f.person(), "overview")) : "";
}

// An Android phone's Setup button: the Companion app's steps.
function androidSetupAlert(){
  return t("To enable phone tracking:") + "\n\n" + [
    t("Open the HA Companion App on your phone"),
    t("Go to Settings > Companion App > Manage Sensors"),
    t("Find 'BLE Transmitter' and enable it"),
    t("Turn on 'Transmit enabled'"),
    t("Restart Home Assistant"),
  ].map((s, i) => `${i + 1}. ${s}`).join("\n") + "\n\n" + t("The BLE Transmitter sensor must be registered with HA before PadSpan can track the phone.");
}

/** The phone list: discovery through padspan_ha/companion_discover, then one row for each phone. */
export function phoneTrackingList(ctx) {
  const { el } = ctx.helpers;
  const _aPhoneBody = el("div", { "data-phone-list": "" });
  const _aLoadMsg = el("div",{class:"muted",style:"font-size:12px;margin-bottom:10px"}, t("Discovering phones..."));
  _aPhoneBody.appendChild(_aLoadMsg);
  (async () => {
    try {
      const res = await ctx.actions.wsCall("padspan_ha/companion_discover", {});
      const phones = res.phones || [];
      if (!phones.length) {
        _aLoadMsg.textContent = iphoneGuideOn(ctx.state.settings) ? noPhonesText()
          : t("No phones detected. Enable the HA Companion App with BLE Transmitter.");
        _aLoadMsg.style.color = "#64748b";
        return;
      }

      // An iPhone in the list is told about whatever the setting says (its row shows Setup, never BLE Transmitter).
      const _anyIphone = phones.some(p => isApplePhone(p));
      _aLoadMsg.textContent = (iphoneGuideOn(ctx.state.settings) || _anyIphone) ? t("Phones running the HA Companion App. Click to track; an iPhone shows Setup.")
        : t("Phones running the HA Companion App with BLE Transmitter. Click to track.");

      for (const phone of phones) {
        const row = document.createElement("div");
        row.style.cssText = "display:flex;align-items:center;gap:10px;padding:8px;border-radius:6px;background:var(--ps-ground);margin-bottom:6px";

        // Phone icon + name
        const info = document.createElement("div");
        info.style.cssText = "flex:1;min-width:0";
        const nameEl = document.createElement("div");
        nameEl.style.cssText = "font-weight:600;font-size:14px;color:var(--ps-text)";
        nameEl.textContent = phone.device_name || t("Phone");
        info.appendChild(nameEl);

        const meta = document.createElement("div");
        meta.style.cssText = "font-size:11px;color:var(--ps-faint);margin-top:2px";
        const statusParts = [];
        if (phone.is_disabled) statusParts.push(t("Entity disabled in HA"));
        else if (phone.is_transmitting) statusParts.push(t("BLE active"));
        else statusParts.push(t("BLE off"));
        if (!phone.is_disabled) {
          if (phone.is_visible) statusParts.push(t("visible to receivers"));
          else statusParts.push(t("not seen yet"));
        }
        if (phone.existing_label) statusParts.push(t("labelled: {label}", { label: phone.existing_label }));
        statusParts.push(phone.has_irk ? "IRK \u2713" : t("no IRK"));
        meta.textContent = statusParts.join(" · ");
        info.appendChild(meta);
        // The Companion app's own transmitter settings, when they are too weak.
        const weak = transmitterAdvice(phone.attributes);
        if (weak) info.appendChild(el("div", { "data-phone-weak": "", style: "font-size:11px;color:var(--ps-text-amber);margin-top:3px;line-height:1.4" }, weak));

        // IRK add form for phones without IRK (advanced view)
        if (!phone.has_irk && !phone.is_disabled) {
          const irkRow = document.createElement("div");
          irkRow.style.cssText = "margin-top:4px;display:flex;align-items:center;gap:6px;flex-wrap:wrap";
          const irkHint = document.createElement("span");
          irkHint.style.cssText = "font-size:10px;color:var(--ps-text-amber)";
          irkHint.textContent = t("No IRK") + " \u2014 ";
          irkRow.appendChild(irkHint);
          const addIrkBtn = document.createElement("button");
          addIrkBtn.style.cssText = "font-size:10px;padding:2px 8px;border-radius:3px;cursor:pointer;border:1px solid #2563eb;background:#1e3a5f;color:#93c5fd";
          addIrkBtn.textContent = t("Add IRK");
          const keyF = _rowKeyFields(ctx, phone);
          const irkInput = document.createElement("input");
          irkInput.type = "text";
          irkInput.placeholder = t("Paste IRK (hex or base64)");
          // "Save unverified" is for the key it was offered for: an edited key is checked again.
          irkInput.addEventListener("input", () => { if (irkSaveBtn._force || irkSaveBtn._tie || irkSaveBtn._dead) { irkSaveBtn._force = false; irkSaveBtn._tie = false; irkSaveBtn._dead = false; irkSaveBtn.disabled = false; irkSaveBtn.textContent = t("Save"); irkSaveBtn.style.color = "#4ade80"; irkSaveBtn.style.borderColor = "#16a34a"; } });
          irkInput.style.cssText = "font-size:10px;padding:2px 6px;background:var(--ps-ground);color:var(--ps-text);border:1px solid var(--ps-sage-line);border-radius:3px;width:220px;box-sizing:content-box;display:none;font-family:monospace";
          const irkSaveBtn = document.createElement("button");
          irkSaveBtn.style.cssText = "font-size:10px;padding:2px 8px;border-radius:3px;cursor:pointer;border:1px solid #16a34a;background:#052e16;color:#4ade80;display:none";
          irkSaveBtn.textContent = t("Save");
          addIrkBtn.addEventListener("click", (e) => {
            e.stopPropagation();
            addIrkBtn.style.display = "none";
            irkInput.style.display = "inline";
            irkSaveBtn.style.display = "inline";
            if (keyF) keyF.node.style.display = "inline-flex";
            irkHelp.style.display = "block";
            irkInput.focus();
          });
          irkSaveBtn.addEventListener("click", async (e) => {
            e.stopPropagation();
            const irk = irkInput.value.trim();
            if (!irk) return;
            irkSaveBtn.textContent = t("Saving...");
            irkSaveBtn.disabled = true;
            try {
              let why = "";
              if (keyF) why = await _rowKeySave(ctx, phone, keyF, irk, irkSaveBtn._force === true, irkSaveBtn._tie === true);
              else await ctx.actions.wsCall("padspan_ha/irk_add", {
                name: phone.device_name || "Phone",
                irk_hex: irk,
                force: irkSaveBtn._force === true,
              });
              irkRow.innerHTML = "";
              const ok = document.createElement("span");
              ok.style.cssText = "font-size:10px;color:#4ade80";
              ok.textContent = "\u2713 " + t("IRK saved — tracking will activate within 60 seconds") + (why ? " " + why : "");
              irkRow.appendChild(ok);
            } catch (err) {
              irkSaveBtn.textContent = t("Error");
              irkSaveBtn.style.color = "#f87171";
              irkSaveBtn.style.borderColor = "#dc2626";
              const errDiv = document.createElement("div");
              errDiv.style.cssText = "font-size:10px;color:var(--ps-text-bad);width:100%;margin-top:2px";
              errDiv.textContent = ctx.helpers.errorText(err);
              irkRow.appendChild(errDiv);
              irkSaveBtn.disabled = false;
              // A phone asleep or away can't be checked against live traffic; the
                // backend asks for "save unverified", which Retry never sent.
                if (err && err.code === "unverified") { irkSaveBtn._force = true; irkSaveBtn.textContent = t("Save unverified"); }
                // A key PadSpan already has: this row's phone's only by the person's say (the steps' own button).
                else if (err && err.code === "duplicate" && keyF && phone.device_id) { irkSaveBtn._tie = true; irkSaveBtn.textContent = t("It's this phone's key"); }
                // Another phone's key: it stays that phone's, so nothing to press again until another key is typed.
                else if (err && err.code === "tied_elsewhere") { irkSaveBtn._tie = false; irkSaveBtn._dead = true; irkSaveBtn.disabled = true; irkSaveBtn.textContent = t("Save"); }
                else irkSaveBtn.textContent = t("Retry");
            }
          });
          irkRow.appendChild(addIrkBtn);
          if (keyF) irkRow.appendChild(keyF.node);
          irkRow.appendChild(irkInput);
          irkRow.appendChild(irkSaveBtn);
          const irkHelp = document.createElement("div");
          irkHelp.style.cssText = "font-size:10px;color:var(--ps-faint);width:100%;margin-top:2px;display:none";
          irkHelp.textContent = isApplePhone(phone) ? iphoneKeyHelp() : t("IRK is optional — your phone is already tracked via iBeacon. For IRK (enhanced tracking), see Settings \u2192 Phone Tracking for extraction methods.");
          irkRow.appendChild(irkHelp);
          info.appendChild(irkRow);
        }
        row.appendChild(info);

        // Phone registered but BLE sensor not enabled (common on Android)
        if (phone.state === "sensor_not_registered") {
          // An iPhone gets the key reader's steps instead (or done, once its key is linked).
          const _iphone = isApplePhone(phone);
          meta.textContent = _iphone ? iphoneRowMeta(ctx, phone) : (phone.model ? phone.model + " · " : "") + t("BLE Transmitter sensor not enabled in Companion App");
          const setupBtn = document.createElement("button");
          setupBtn.className = "btn inline";
          setupBtn.style.cssText = "font-size:12px;padding:4px 14px;color:var(--ps-text-amber);border-color:var(--ps-rust-line);font-weight:600;white-space:nowrap";
          setupBtn.textContent = t("Setup");
          if (_iphone) iphoneRowButton(ctx, phone, setupBtn);
          else setupBtn.addEventListener("click", () => {
            tell(ctx, { title: t("Setup"), text: androidSetupAlert() });
          });
          row.appendChild(setupBtn);
          _aPhoneBody.appendChild(row);
          continue;
        }

        // Disabled entity — enable + auto-follow
        if (phone.is_disabled) {
          const enableBtn = document.createElement("button");
          enableBtn.className = "btn inline";
          enableBtn.style.cssText = "font-size:12px;padding:4px 14px;color:var(--ps-text-amber);border-color:var(--ps-rust-line);font-weight:600;white-space:nowrap";
          enableBtn.textContent = t("Enable & Track");
          enableBtn.addEventListener("click", async () => {
            enableBtn.disabled = true;
            enableBtn.textContent = t("Enabling...");
            try {
              // Enable the entity via HA entity registry
              await ctx.actions.wsCall("config/entity_registry/update", {
                entity_id: phone.entity_id,
                disabled_by: null,
              });
              // Also auto-follow so the notify command turns on BLE transmitter
              if (phone.ibeacon_key) {
                await ctx.actions.wsCall("padspan_ha/companion_follow", {
                  ibeacon_key: phone.ibeacon_key,
                  device_name: phone.device_name,
                  entity_id: phone.entity_id,
                });
              }
              enableBtn.textContent = t("Enabled — restart HA");
              enableBtn.style.color = "#4ade80";
              enableBtn.style.borderColor = "#065f46";
              meta.textContent = phone.ibeacon_key ? t("Entity enabled & BLE command sent. Restart Home Assistant to complete setup.")
                : t("Entity enabled. Restart Home Assistant, then turn on the BLE Transmitter in the Companion app (or follow the phone here).");
            } catch (e) {
              enableBtn.textContent = t("Enable manually");
              enableBtn.disabled = false;
              meta.textContent = t("Go to HA → Settings → Devices → {name} → Entities → BLE Transmitter → Enable", { name: phone.device_name });
            }
          });
          row.appendChild(enableBtn);
          _aPhoneBody.appendChild(row);
          continue;
        }

        // Status badge + untrack
        if (phone.is_followed) {
          const btnWrap = document.createElement("div");
          btnWrap.style.cssText = "display:flex;align-items:center;gap:6px;flex-wrap:wrap";
          const badge = document.createElement("span");
          if (phone.is_visible) {
            badge.style.cssText = "font-size:11px;color:#4ade80;font-weight:600;padding:3px 8px;border:1px solid #065f46;border-radius:4px";
            badge.textContent = t("Tracked");
          } else if (phone.is_transmitting) {
            badge.style.cssText = "font-size:11px;color:var(--ps-text-warn);font-weight:600;padding:3px 8px;border:1px solid var(--ps-rust-line);border-radius:4px";
            badge.textContent = t("Waiting for signal");
          } else {
            badge.style.cssText = "font-size:11px;color:var(--ps-text-bad);font-weight:600;padding:3px 8px;border:1px solid var(--ps-bad-line);border-radius:4px";
            badge.textContent = t("BLE off");
          }
          btnWrap.appendChild(badge);
          const unBtn = document.createElement("button");
          unBtn.className = "btn inline";
          unBtn.style.cssText = "font-size:11px;padding:3px 10px;color:var(--ps-text-bad);border-color:var(--ps-bad-line)";
          unBtn.textContent = t("Stop tracking");
          unBtn.addEventListener("click", async () => {
            if (!(await ask(ctx, { danger: true, yes: t("Stop tracking"), text: phone.device_name ? t("Stop tracking {name} and remove its label?", { name: phone.device_name }) : t("Stop tracking this phone and remove its label?") }))) return;
            unBtn.disabled = true;
            unBtn.textContent = t("Removing...");
            try {
              await ctx.actions.wsCall("padspan_ha/companion_unfollow", {
                ibeacon_key: phone.ibeacon_key,
              });
              // Sync local state
              const fk = phone.ibeacon_key.toUpperCase();
              ctx.state.followedAddrs.delete(fk);
              try { localStorage.setItem("padspan_followed", JSON.stringify([...ctx.state.followedAddrs])); } catch(e){}
              badge.textContent = t("Removed");
              badge.style.color = "#64748b";
              badge.style.borderColor = "#2d4a38";
              unBtn.style.display = "none";
              setTimeout(() => ctx.actions.renderRooms(), 1500);
            } catch (e) {
              unBtn.textContent = "Error";
              unBtn.disabled = false;
            }
          });
          btnWrap.appendChild(unBtn);
          row.appendChild(btnWrap);
        } else {
          // Follow button
          const btn = document.createElement("button");
          btn.className = "btn inline";
          btn.style.cssText = "font-size:12px;padding:4px 14px;color:var(--ps-text-blue);border-color:#2563eb;font-weight:600";
          btn.textContent = t("Track this phone");
          btn.addEventListener("click", async () => {
            btn.disabled = true;
            btn.textContent = t("Setting up...");
            try {
              const r = await ctx.actions.wsCall("padspan_ha/companion_follow", {
                ibeacon_key: phone.ibeacon_key,
                device_name: phone.device_name,
                entity_id: phone.entity_id,
              });
              // Sync local followed set so Follow view + overview see it immediately
              if (r.follow_key) {
                ctx.state.followedAddrs.add(r.follow_key);
                try { localStorage.setItem("padspan_followed", JSON.stringify([...ctx.state.followedAddrs])); } catch(e){}
              }
              // Show status based on actual phone state
              if (r.verified_label && r.verified_followed) {
                if (phone.is_visible) {
                  btn.textContent = t("Tracked!");
                  btn.style.cssText = "font-size:12px;padding:4px 14px;color:#4ade80;border-color:#065f46;font-weight:600";
                  meta.textContent = t("Tagged as \"{label}\" · visible to receivers", { label: r.verified_label });
                } else if (phone.is_transmitting || r.transmitter_enabled) {
                  btn.textContent = t("Registered — waiting for signal");
                  btn.style.cssText = "font-size:12px;padding:4px 14px;color:var(--ps-text-warn);border-color:var(--ps-rust-line);font-weight:600";
                  meta.textContent = t("Tagged as \"{label}\" · BLE active but not yet seen by receivers. Walk near a receiver.", { label: r.verified_label });
                } else {
                  btn.textContent = t("Registered — enable BLE");
                  btn.style.cssText = "font-size:12px;padding:4px 14px;color:var(--ps-text-amber);border-color:var(--ps-rust-line);font-weight:600";
                  meta.textContent = t("Tagged as \"{label}\" · BLE transmitter is OFF. Enable it in Companion App → Settings → Companion app → Manage sensors → BLE Transmitter.", { label: r.verified_label });
                }
              } else {
                btn.textContent = t("Error saving — retry");
                btn.style.cssText = "font-size:12px;padding:4px 14px;color:var(--ps-text-bad);border-color:var(--ps-bad-line);font-weight:600";
                btn.disabled = false;
              }
              // Refresh to update map + follow view
              setTimeout(() => ctx.actions.renderRooms(), 1500);
            } catch (e) {
              btn.textContent = t("Error — try again");
              btn.style.color = "#f87171";
              btn.disabled = false;
            }
          });
          row.appendChild(btn);
        }

        _aPhoneBody.appendChild(row);
      }

      // Help note
      const helpNote = el("div",{style:"font-size:11px;color:var(--ps-faint);margin-top:8px"},
        (iphoneGuideOn(ctx.state.settings) || _anyIphone) ? helpNoteText() :
        t("Not seeing your phone? Open Companion App \u2192 Settings \u2192 Companion App \u2192 Manage Sensors \u2192 BLE Transmitter \u2192 Enable. The phone will appear here once the transmitter is active."));
      _aPhoneBody.appendChild(helpNote);
    } catch (e) {
      _aLoadMsg.textContent = t("Phone discovery error: {why}", { why: ctx.helpers.errorText(e) });
      _aLoadMsg.style.color = "#f87171";
    }
  })();
  return _aPhoneBody;
}
