class NCPropertyManager extends Application {
  static get defaultOptions() {
    return foundry.utils.mergeObject(super.defaultOptions, {
      id: "nc-property-manager",
      title: "Night City Property Manager",
      template: "modules/nightcity-properties/templates/manager.hbs",
      width: 700, height: "auto", resizable: true
    });
  }
  async getData() {
    const all = game.journal.contents.filter(j => j.getFlag("nightcity-properties", "data"));
    return { properties: all };
  }
  activateListeners(html) {
    super.activateListeners(html);
    html.on("click", "[data-action='create']", () => NCProperty.create());
    html.on("click", "[data-action='open']", ev => NCProperty.open(ev));
    html.on("click", "[data-action='tick-one']", ev => NCProperty.tick(ev));
    html.on("click", "[data-action='payout']", ev => NCProperty.payout(ev));
    html.on("click", "[data-action='tick-all']", async () => {
      for (const j of game.journal.contents.filter(j => j.getFlag("nightcity-properties","data"))) {
        await NCProperty.runTick(j);
      }
      ui.notifications.info("Cycle advanced for all properties.");
      this.render();
    });
  }
}

class NCPropertySheet extends Application {
  constructor(journal) { super(); this.journal = journal; }
  static get defaultOptions() {
    return foundry.utils.mergeObject(super.defaultOptions, {
      id: "nc-property-sheet",
      title: "Property",
      template: "modules/nightcity-properties/templates/sheet.hbs",
      width: 700, height: "auto"
    });
  }
  async getData() {
    const data = this.journal.getFlag("nightcity-properties", "data");
    const types = ["business","real-estate","franchise","factory","club","service","other"];
    return { ...this.journal, flags: { "nightcity-properties": { data } }, types };
  }
  activateListeners(html) {
    super.activateListeners(html);
    html.on("click","[data-action='add-owner']", async () => {
      const d = this.journal.getFlag("nightcity-properties","data");
      d.owners.push({ actorId: "", shares: 0 });
      await this.journal.setFlag("nightcity-properties","data", d);
      this.render();
    });
    html.on("click","[data-action='remove-owner']", async (ev) => {
      const idx = Number(ev.currentTarget.dataset.idx);
      const d = this.journal.getFlag("nightcity-properties","data");
      d.owners.splice(idx,1);
      await this.journal.setFlag("nightcity-properties","data", d);
      this.render();
    });
    html.on("click","[data-action='save']", async () => {
      const form = html[0].querySelector("section");
      const get = name => form.querySelector(`[name='${name}']`)?.value;
      const d = this.journal.getFlag("nightcity-properties","data");
      this.journal.update({ name: get("name") ?? this.journal.name });
      d.type = get("flags.nightcity-properties.data.type") ?? d.type;
      d.location.district = get("flags.nightcity-properties.data.location.district") ?? d.location.district;
      d.finance.base = Number(get("flags.nightcity-properties.data.finance.base") ?? d.finance.base);
      d.finance.mult = Number(get("flags.nightcity-properties.data.finance.mult") ?? d.finance.mult);
      d.finance.variance = Number(get("flags.nightcity-properties.data.finance.variance") ?? d.finance.variance);
      d.finance.expenses = Number(get("flags.nightcity-properties.data.finance.expenses") ?? d.finance.expenses);
      d.operations.security = Number(get("flags.nightcity-properties.data.operations.security") ?? d.operations.security);
      d.operations.heat = Number(get("flags.nightcity-properties.data.operations.heat") ?? d.operations.heat);
      await this.journal.setFlag("nightcity-properties","data", d);
      ui.notifications.info("Property saved.");
      this.render();
    });
    html.on("click","[data-action='tick']", async () => { await NCProperty.runTick(this.journal); });
    html.on("click","[data-action='payout']", async () => { await NCProperty.distribute(this.journal); });
  }
}

const NCProperty = {
  async create() {
    const je = await JournalEntry.create({ name: "New Property", content: "" });
    const data = {
      name: "New Property",
      type: "business",
      location: { district: "Heywood" },
      owners: [],
      finance: { baseValue: 100000, liquidity: 0, revenueFormula: "", base: 1200, mult: 1.0, variance: 50, expenses: 800, taxRate: 0.0 },
      operations: { staff: [], upgrades: [], security: 2, reputation: 0, heat: 10, riskTolerance: 1 },
      links: {},
      logs: []
    };
    await je.setFlag("nightcity-properties","data", data);
    new NCPropertySheet(je).render(true);
  },
  async open(ev) {
    const id = ev.currentTarget.closest("[data-doc]")?.dataset.doc;
    const je = game.journal.get(id);
    new NCPropertySheet(je).render(true);
  },
  async tick(ev) {
    const id = ev.currentTarget.closest("[data-doc]")?.dataset.doc;
    const je = game.journal.get(id);
    await this.runTick(je);
  },
  async runTick(je) {
    const d = je.getFlag("nightcity-properties","data");
    const d10 = () => Math.ceil(Math.random()*10);
    const variance = d.finance.variance * d10();
    const gross = Math.round(d.finance.base * d.finance.mult + variance);
    const heatPenalty = Math.round((d.operations.heat/100) * Math.max(0, gross*0.2));
    const netBeforeTax = gross - d.finance.expenses - heatPenalty;
    const tax = Math.max(0, Math.round(netBeforeTax * (d.finance.taxRate || 0)));
    const net = netBeforeTax - tax;

    d.operations.heat = Math.max(0, d.operations.heat - 1);
    d.logs.push({ ts: Date.now(), kind: "tick", text: `Tick net ${net}`, delta: net });
    d.finance.liquidity += net;
    await je.setFlag("nightcity-properties","data", d);

    const html = `
      <div class="nc-card">
        <div class="nc-title">Night City Ledger — ${je.name}</div>
        <div class="nc-grid">
          <div>Gross: ${gross}</div>
          <div>Expenses: ${d.finance.expenses}</div>
          <div>Heat Penalty: ${heatPenalty}</div>
          <div>Tax: ${tax}</div>
          <div><strong>Net:</strong> ${net}</div>
          <div>Heat: ${d.operations.heat}</div>
        </div>
        <div>Liquidity: ${d.finance.liquidity}</div>
      </div>
    `;
    ChatMessage.create({ content: html });
    ui.notifications.info(`Tick completed for ${je.name}`);
  },
  async payout(evOrJe) {
    const je = evOrJe._id ? evOrJe : game.journal.get(evOrJe.currentTarget.closest("[data-doc]")?.dataset.doc);
    await this.distribute(je);
  },
  async distribute(je) {
    const d = je.getFlag("nightcity-properties","data");
    const pool = Math.max(0, d.finance.liquidity);
    if (!pool || !d.owners?.length) return ui.notifications.warn("Nothing to distribute or no owners set.");
    let out = "";
    let remaining = pool;
    for (const o of d.owners) {
      const actor = game.actors.get(o.actorId);
      const cut = Math.floor(pool * (o.shares/100));
      remaining -= cut;
      out += `<div>${actor ? actor.name : o.actorId}: ${cut}</div>`;
    }
    d.finance.liquidity = remaining;
    d.logs.push({ ts: Date.now(), kind: "payout", text: `Distributed ${pool-remaining}` });
    await je.setFlag("nightcity-properties","data", d);
    ChatMessage.create({ content: `<div class="nc-card"><div class="nc-title">Payout — ${je.name}</div>${out}<div>Treasury Remainder: ${remaining}</div></div>` });
  }
};

Hooks.once("init", () => {
  game.settings.register("nightcity-properties","showJournalHeaderButton", {
    name: "Show Manager on Journal Sidebar", scope: "client", config: true, type: Boolean, default: true
  });
});

Hooks.once("ready", () => {
  // Add a button on the Journal directory header
  const inject = () => {
    const tab = ui.sidebar?.tabs?.journal;
    if (!tab) return;
    const header = tab.element.find(".directory-header .header-actions");
    if (header.find("[data-action='open-nc-manager']").length) return;
    const btn = $(`<button class="nc-btn" data-action="open-nc-manager" title="Night City Property Manager"><i class="fas fa-city"></i> Properties</button>`);
    btn.on("click", () => new NCPropertyManager().render(true));
    header.append(btn);
  };
  Hooks.on("renderJournalDirectory", inject);
  inject();
});
