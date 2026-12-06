"use strict";

const pageSize = 20;
const number = new Intl.NumberFormat("en");
const alphabet = new Intl.Collator("en", { sensitivity: "base" });
const byId = (id) => document.getElementById(id);
const filters = byId("filters");
const search = byId("search");
const language = byId("language");
const topic = byId("topic");
const sort = byId("sort");
const archived = byId("archived");
const reset = byId("reset");
const list = byId("repositories");
const results = byId("results");
const pager = byId("pager");
const previous = byId("previous");
const next = byId("next");

let page = 1;

function element(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function countsFor(items) {
  const counts = new Map();
  for (const item of items) {
    if (item) counts.set(item, (counts.get(item) ?? 0) + 1);
  }
  return counts;
}

function fillOptions(select, counts) {
  const names = [...counts.keys()].sort(alphabet.compare);
  for (const name of names) {
    select.add(new Option(`${name} (${number.format(counts.get(name))})`, name));
  }
}

function showCatalog() {
  byId("catalog-title").focus();
}

function applyFilter(select, value) {
  select.value = select.value === value ? "" : value;
  select.dispatchEvent(new Event("change", { bubbles: true }));
  showCatalog();
}

function populateChart(container, counts, select) {
  const top = [...counts].sort(([nameA, countA], [nameB, countB]) =>
    countB - countA || alphabet.compare(nameA, nameB)
  ).slice(0, 6);
  if (top.length === 0) {
    container.append(element("li", "chart-empty", "No data"));
    return [];
  }

  const maximum = top[0][1];
  return top.map(([name, count]) => {
    const row = element("li");
    const button = element("button");
    button.type = "button";
    button.title = name;
    button.setAttribute("aria-label", `Filter by ${name}, ${number.format(count)} repositories`);
    const track = element("span", "bar-track");
    track.setAttribute("aria-hidden", "true");
    const fill = element("span", "bar-fill");
    fill.style.width = `${count / maximum * 100}%`;
    track.append(fill);
    button.append(element("span", "chart-label", name), track, element("span", "count", number.format(count)));
    button.addEventListener("click", () => applyFilter(select, name));
    row.append(button);
    container.append(row);
    return { button, name, select };
  });
}

function repositoryRow(repo) {
  const row = element("li");
  const details = element("div");
  const title = element("h3", "repository-title");
  const link = element("a", "", repo.name);
  const slug = repo.name.split("/").map(encodeURIComponent).join("/");
  link.href = `https://github.com/${slug}`;
  title.append(link);
  details.append(title);

  if (repo.description) details.append(element("p", "", repo.description));
  const metadata = element("div", "metadata");
  if (repo.language) {
    const label = element("span");
    label.append(element("span", "language-dot"), repo.language);
    metadata.append(label);
  }
  if (repo.archived) metadata.append(element("span", "archived-label", "Archived"));
  for (const name of repo.topics.slice(0, 5)) {
    const tag = element("button", "tag", name);
    tag.type = "button";
    tag.setAttribute("aria-label", `Filter by topic ${name}`);
    tag.addEventListener("click", () => applyFilter(topic, name));
    metadata.append(tag);
  }
  if (metadata.hasChildNodes()) details.append(metadata);

  const stars = element("div", "star-count");
  const count = number.format(repo.stars);
  const icon = element("span", "", "★");
  icon.setAttribute("aria-hidden", "true");
  stars.setAttribute("aria-label", `${count} stars`);
  stars.append(icon, ` ${count}`);
  row.append(details, stars);
  return row;
}

function initialize({ user, repositories }) {
  const owner = byId("owner");
  owner.textContent = user;
  owner.href = `https://github.com/${encodeURIComponent(user)}`;
  const languages = countsFor(repositories.map((repo) => repo.language));
  const topics = countsFor(repositories.flatMap((repo) => repo.topics));
  byId("repo-total").textContent = number.format(repositories.length);
  byId("language-total").textContent = number.format(languages.size);
  byId("topic-total").textContent = number.format(topics.size);

  fillOptions(language, languages);
  fillOptions(topic, topics);
  const bars = [
    ...populateChart(byId("languages"), languages, language),
    ...populateChart(byId("topics"), topics, topic),
  ];

  const searchable = repositories.map((repo) => ({
    ...repo,
    searchText: [repo.name, repo.description, repo.language, ...repo.topics].join(" ").toLowerCase(),
  }));

  function render() {
    const terms = search.value.trim().toLowerCase().split(/\s+/).filter(Boolean);
    const matches = searchable.filter((repo) =>
      terms.every((term) => repo.searchText.includes(term)) &&
      (!language.value || repo.language === language.value) &&
      (!topic.value || repo.topics.includes(topic.value)) &&
      (!archived.checked || !repo.archived)
    );
    if (sort.value === "stars") matches.sort((a, b) => b.stars - a.stars || alphabet.compare(a.name, b.name));
    if (sort.value === "name") matches.sort((a, b) => alphabet.compare(a.name, b.name));

    const last = Math.ceil(matches.length / pageSize);
    const start = (page - 1) * pageSize;
    const end = Math.min(start + pageSize, matches.length);
    list.replaceChildren(...matches.slice(start, end).map(repositoryRow));
    results.textContent = matches.length
      ? `Showing ${number.format(start + 1)}–${number.format(end)} of ${number.format(matches.length)} repositories`
      : "No repositories match the current filters.";
    pager.hidden = last < 2;
    byId("page-number").textContent = `Page ${page} of ${last}`;
    previous.disabled = page <= 1;
    next.disabled = page >= last;
    reset.hidden = !(terms.length || language.value || topic.value || sort.value !== "recent" || archived.checked);
    for (const { button, name, select } of bars) {
      button.setAttribute("aria-pressed", String(select.value === name));
    }
  }

  function refresh() {
    page = 1;
    render();
  }

  filters.addEventListener("submit", (event) => event.preventDefault());
  search.addEventListener("input", refresh);
  filters.addEventListener("change", refresh);
  reset.addEventListener("click", () => {
    filters.reset();
    refresh();
    search.focus();
  });
  previous.addEventListener("click", () => {
    page--;
    render();
    showCatalog();
  });
  next.addEventListener("click", () => {
    page++;
    render();
    showCatalog();
  });
  render();
}

fetch("./data.json")
  .then((response) => {
    if (!response.ok) throw new Error(`Repository data returned HTTP ${response.status}`);
    return response.json();
  })
  .then(initialize)
  .catch((error) => {
    results.textContent = "Could not load repositories. Reload the page to try again.";
    console.error(error);
  });
