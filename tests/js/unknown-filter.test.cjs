const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { join } = require("node:path");
const { setImmediate: settle } = require("node:timers/promises");
const { test } = require("node:test");
const { runInNewContext } = require("node:vm");

const app = readFileSync(join(__dirname, "../../js/app.js"), "utf8");

class FixtureElement extends EventTarget {
    children = [];
    attributes = new Map();
    style = {};
    text = "";

    constructor() {
        super();
        const classes = new Set();
        this.classList = {
            add: (name) => classes.add(name),
            remove: (name) => classes.delete(name),
            contains: (name) => classes.has(name),
            toggle: (name, force) => force ? classes.add(name) : classes.delete(name)
        };
    }

    get firstChild() {
        return this.children[0] || null;
    }

    get textContent() {
        return this.text + this.children.map((child) => child.textContent).join("");
    }

    set textContent(value) {
        this.text = String(value);
        this.children = [];
    }

    appendChild(child) {
        child.parentElement = this;
        this.children.push(child);
    }

    removeChild(child) {
        this.children.splice(this.children.indexOf(child), 1);
        child.parentElement = null;
    }

    getAttribute(name) {
        return this.attributes.get(name) ?? null;
    }

    setAttribute(name, value) {
        this.attributes.set(name, String(value));
    }

    querySelector(selector) {
        return this.querySelectorAll(selector)[0] || null;
    }

    querySelectorAll(selector) {
        const attribute = /^\[([\w-]+)(?:="([^"]*)")?\]$/.exec(selector);
        if (!attribute) return [];

        const [, name, expected] = attribute;
        return this.children.flatMap((child) => {
            const value = child.getAttribute(name);
            const matches = value !== null && (expected === undefined || value === expected);
            const descendants = child.querySelectorAll(selector);
            return matches ? [child, ...descendants] : descendants;
        });
    }

    getContext() {
        return { canvas: this, createLinearGradient: () => ({ addColorStop() {} }) };
    }

    showModal() {
        this.open = true;
    }

    close() {
        this.open = false;
        this.dispatchEvent(new Event("close"));
    }
}

function cityReport() {
    return {
        ok: true,
        type: "city",
        kind: "dimension",
        axisLabel: "City",
        aggregateLabel: "Other",
        periods: {
            today: {
                Unknown: 60, " uNkNoWn ": 5, "-": 10, " - ": 5,
                Berlin: 20, Hamburg: 10, "Unknown Player": 8, "Rock-Pop": 7, Other: 5
            },
            yesterday: { Unknown: 6, "-": 5 },
            "7days": [],
            "30days": { Unknown: 100, Hamburg: 25, Berlin: 5, Other: 20 }
        }
    };
}

function createPage(variant, reports) {
    const isHub = variant === "hub";
    const elements = new Map();
    const charts = new Map();
    const document = new FixtureElement();
    document.documentElement = new FixtureElement();
    document.getElementById = (id) => elements.get(id) || null;
    document.createElement = () => new FixtureElement();

    function addElement(id) {
        const element = document.createElement();
        elements.set(id, element);
        return element;
    }

    function addButton(parent, attribute, value) {
        const button = document.createElement();
        button.setAttribute(attribute, value);
        parent.appendChild(button);
        return button;
    }

    const root = addElement(isHub ? "spStatsHub" : "spStandaloneReport");
    const periodGroup = isHub ? addElement("hubPeriodGroup") : root;
    const periodAttribute = isHub ? "data-hub-period" : "data-report-period";
    if (isHub) {
        root.setAttribute("data-initial-type", "city");
        root.setAttribute("data-initial-period", "today");
        for (const type of Object.keys(reports)) addButton(root, "data-hub-type", type);
    } else {
        addElement("spcast-report-payload").textContent = JSON.stringify(reports.city);
        for (const period of Object.keys(reports.city.periods)) {
            const button = addButton(root, periodAttribute, period);
            addButton(button, "data-period-badge", period);
        }
    }

    const filter = addElement(variant + "HideUnknown");
    const label = document.createElement();
    label.appendChild(filter);
    filter.checked = true;
    filter.disabled = true;

    const search = addElement(variant + "TableSearch");
    const chart = addElement(isHub ? "hubMainChart" : "standaloneReportChart");
    const emptyBox = addElement(variant + "ChartEmpty");
    const emptyMessage = addElement(variant + "EmptyMessage");
    const body = addElement(variant + "RankingBody");
    const total = addElement(isHub ? "hubStat1Value" : "reportStatTotal");
    const unique = addElement(isHub ? "hubStat2Value" : "reportStatUnique");
    const top = addElement(isHub ? "hubStat3Value" : "reportStatTop");
    const dialog = addElement("spEntryDetailDialog");
    const detailRank = addElement("spDetailKpiRank");
    const detailShare = addElement("spDetailKpiShare");
    const detailTrend = addElement("spDetailKpiTrend");
    const refresh = addElement("spManualRefreshBtn");
    addElement("hubLoadingOverlay");
    addElement("countdown");
    let tick;

    runInNewContext(app, {
        document,
        window: { addEventListener() {} },
        HTMLDialogElement: FixtureElement,
        Chart: class {
            constructor(context, config) {
                this.canvas = context.canvas;
                charts.set(this.canvas, config);
            }

            destroy() {
                charts.delete(this.canvas);
            }
        },
        AbortController,
        async fetch(url) {
            const query = new URL(url, "https://example.test/").searchParams;
            const response = query.get("action") === "pulse" ? { ok: true } : await reports[query.get("type")];
            return { json: async () => response };
        },
        setInterval(callback) {
            tick = callback;
        }
    }, { filename: "js/app.js" });
    document.dispatchEvent(new Event("DOMContentLoaded"));

    return {
        filter, search, emptyBox, emptyMessage, body, total, unique, top, dialog, detailRank, detailShare, detailTrend,
        get chartLabels() {
            const labels = charts.get(chart)?.data.labels;
            return labels && Array.from(labels);
        },
        get chartType() {
            return charts.get(chart)?.type;
        },
        hideUnknown(checked) {
            filter.checked = checked;
            filter.dispatchEvent(new Event("change"));
        },
        selectPeriod(period) {
            periodGroup.querySelector("[" + periodAttribute + '="' + period + '"]').dispatchEvent(new Event("click"));
        },
        periodCount(period) {
            return root.querySelector('[data-period-badge="' + period + '"]').textContent;
        },
        selectCategory(type) {
            root.querySelector('[data-hub-type="' + type + '"]').dispatchEvent(new Event("click"));
        },
        refresh() {
            refresh.dispatchEvent(new Event("click"));
        },
        advanceSeconds(seconds) {
            for (let elapsed = 0; elapsed < seconds; elapsed++) tick();
        }
    };
}

for (const variant of ["hub", "standalone"]) {
    test(variant + " uses filtered periods for the entire ranking and its details", async () => {
        const reports = { city: cityReport() };
        const page = createPage(variant, reports);
        await settle();

        assert.equal(page.filter.checked, false);
        assert.equal(page.filter.disabled, false);
        assert.equal(page.total.textContent, "130");
        assert.equal(page.top.textContent, "Unknown (60)");

        page.hideUnknown(true);
        assert.deepEqual(page.chartLabels, ["Berlin", "Hamburg", "Unknown Player", "Rock-Pop", "Other"]);
        assert.equal(page.total.textContent, "50");
        assert.equal(page.unique.textContent, "5");
        assert.equal(page.top.textContent, "Berlin (20)");
        assert.equal(page.body.children[0].children[0].textContent, "#1Berlin");
        assert.equal(page.body.children[0].children[2].textContent, "40.0%");
        assert.equal(page.body.children.at(-1).children[0].textContent, "—Other");
        if (variant === "standalone") {
            assert.equal(page.periodCount("today"), "5");
            assert.equal(page.periodCount("yesterday"), "0");
            assert.equal(page.periodCount("30days"), "3");
        }

        page.search.value = "hamburg";
        page.search.dispatchEvent(new Event("input"));
        assert.equal(page.body.children.length, 1);
        assert.equal(page.body.firstChild.children[0].textContent, "#2Hamburg");
        assert.equal(page.body.firstChild.children[2].textContent, "20.0%");
        assert.equal(page.chartLabels.length, 5);
        assert.equal(page.total.textContent, "50");
        page.search.value = "";
        page.search.dispatchEvent(new Event("input"));

        page.body.firstChild.children[0].children[1].dispatchEvent(new Event("click"));
        assert.equal(page.dialog.open, true);
        assert.equal(page.detailRank.textContent, "#1");
        assert.equal(page.detailShare.textContent, "40.0%");
        assert.equal(page.detailTrend.textContent, "+30.0 pp");

        reports.city.periods.today = { Unknown: 999, Berlin: 25, Hamburg: 75 };
        if (variant === "hub") {
            page.refresh();
        } else {
            page.advanceSeconds(45);
        }
        await settle();
        assert.equal(page.filter.checked, true);
        assert.equal(page.total.textContent, "100");
        assert.equal(page.detailRank.textContent, "#2");
        assert.equal(page.detailShare.textContent, "25.0%");
        page.dialog.close();

        page.selectPeriod("yesterday");
        assert.equal(page.total.textContent, "0");
        assert.equal(page.unique.textContent, "0");
        assert.equal(page.top.textContent, "-");
        assert.equal(page.chartLabels, undefined);
        assert.equal(page.emptyBox.classList.contains("d-none"), false);
        assert.equal(page.emptyMessage.textContent, "No known entries for the selected period.");
        assert.equal(page.body.textContent, page.emptyMessage.textContent);

        page.selectPeriod("7days");
        assert.equal(page.body.textContent, "No statistics available for the selected period yet.");
        page.selectPeriod("yesterday");
        page.hideUnknown(false);
        assert.deepEqual(page.chartLabels, ["Unknown", "-"]);
        assert.equal(page.total.textContent, "11");
    });
}

test("the hub filters before chart limits and keeps the selection across categories", async () => {
    const city = cityReport();
    const knownCities = Array.from({ length: 16 }, (_, index) => ["City " + (index + 1), 20 - index]);
    city.periods.today = { Unknown: 100, "-": 40, ...Object.fromEntries(knownCities) };
    const incoming = {
        ok: true, type: "in", kind: "inout", title: "Incoming",
        periods: { realtime: { label: "Realtime", labels: ["10:00", "11:00"], values: [4, 5] } }
    };
    let finishCountryRequest;
    const country = new Promise((resolve) => { finishCountryRequest = resolve; });
    const page = createPage("hub", { city, country, in: incoming });
    await settle();

    page.hideUnknown(true);
    assert.deepEqual(page.chartLabels, knownCities.slice(0, 15).map(([label]) => label));
    assert.equal(page.body.children.length, 16);

    page.selectCategory("country");
    page.selectCategory("city");
    finishCountryRequest({ ...cityReport(), type: "country" });
    await settle();
    assert.equal(page.chartLabels[0], "City 1");

    page.selectCategory("in");
    await settle();
    assert.equal(page.filter.parentElement.classList.contains("d-none"), true);
    assert.equal(page.chartType, "line");

    page.selectCategory("country");
    await settle();
    assert.equal(page.filter.parentElement.classList.contains("d-none"), false);
    assert.equal(page.filter.checked, true);
    assert.equal(page.chartLabels[0], "Berlin");
});
