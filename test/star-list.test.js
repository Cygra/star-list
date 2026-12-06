const assert = require("node:assert/strict");
const { test } = require("node:test");
const { createGitHubClient, generateFiles, getFullList, publishFiles } = require("../star-list");

const repository = (name, fields = {}) => ({
  full_name: `owner/${name}`,
  html_url: `https://github.com/owner/${name}`,
  description: name,
  stargazers_count: 0,
  topics: [],
  ...fields,
});

test("pagination follows full API pages even after filtering non-public repositories", async () => {
  const publicRepos = Array.from({ length: 98 }, (_, i) => repository(`repo-${i}`));
  const requested = [];
  const request = async (method, path) => {
    assert.equal(method, "GET");
    requested.push(path);
    return requested.length === 1
      ? [...publicRepos, repository("private", { private: true }), repository("internal", { visibility: "internal" })]
      : [];
  };

  assert.deepEqual(await getFullList(request, "owner"), publicRepos);
  assert.deepEqual(requested, [
    "/users/owner/starred?per_page=100&page=1",
    "/users/owner/starred?per_page=100&page=2",
  ]);
});

test("empty lists render both files without placeholder repositories", async () => {
  const files = await generateFiles([], "owner", "README.md");
  assert.match(files["README.md"], /All repos starred by owner/);
  assert.doesNotMatch(files["README.md"], /undefined|NaN|github\.com\/owner\//);
  assert.match(files["topTopics.svg"], /<svg/);
  assert.doesNotMatch(files["topTopics.svg"], /NaN|\{\{/);
});

test("the ranking includes real repositories with zero stars", async () => {
  const { "docs/list.md": readme, "topTopics.svg": svg } = await generateFiles([
    repository("zero", { topics: ["shared"] }),
    repository("popular", { stargazers_count: 5, topics: ["shared"] }),
  ], "owner", "docs/list.md");

  const ranking = readme.split("## Repo with the most stars:")[1].split("## Top 20 topics:")[0];
  assert.deepEqual([...ranking.matchAll(/\[owner\/([^\]]+)\]/g)].map((match) => match[1]), ["popular", "zero"]);
  assert.match(svg, /class="topic">shared<\/span>/);
  assert.match(svg, /class="count">2<\/span>/);
});

test("the optional Pages snapshot preserves star order and exposes only the catalog fields", async () => {
  const list = [
    repository("recent", { description: "Quotes: \"hi\"", language: null, archived: true }),
    repository("older", { language: "JavaScript", topics: ["cli"], archived: false }),
  ];
  const files = await generateFiles(list, "owner", "README.md", "site/data.json");
  assert.deepEqual(JSON.parse(files["site/data.json"]), {
    user: "owner",
    repositories: [
      { name: "owner/recent", description: "Quotes: \"hi\"", stars: 0, language: null, topics: [], archived: true },
      { name: "owner/older", description: "older", stars: 0, language: "JavaScript", topics: ["cli"], archived: false },
    ],
  });
});

test("API failures report the request and status without exposing the token", async (t) => {
  t.mock.method(globalThis, "fetch", async (url, options) => {
    assert.equal(url, "https://api.github.com/example");
    assert.equal(options.headers.Authorization, "Bearer test-secret");
    return Response.json({ message: "API rate limit exceeded" }, { status: 403 });
  });
  await assert.rejects(
    createGitHubClient("test-secret")("GET", "/example"),
    { message: "GET https://api.github.com/example (HTTP 403): API rate limit exceeded" },
  );
});

const gitApi = (tree, refError) => {
  const calls = [];
  const responses = [
    { default_branch: "release/main" }, { object: { sha: "head" } },
    { tree: { sha: "base" } }, { sha: tree }, { sha: "commit" }, {},
  ];
  const request = async (...args) => {
    calls.push(args);
    if (args[0] === "PATCH" && refError) throw refError;
    return responses.shift();
  };
  return { request, calls };
};

const files = { "topTopics.svg": "<svg/>", "README.md": "# Stars" };

test("both files are published in one commit using a non-forced branch update", async () => {
  const { request, calls } = gitApi("new-tree");
  await publishFiles(request, "owner", "stars", "owner@example.com", files);

  const base = "/repos/owner/stars";
  assert.deepEqual(calls, [
    ["GET", base],
    ["GET", `${base}/git/ref/heads/release/main`],
    ["GET", `${base}/git/commits/head`],
    ["POST", `${base}/git/trees`, {
      base_tree: "base",
      tree: Object.entries(files).map(([path, content]) => ({ path, content, mode: "100644", type: "blob" })),
    }],
    ["POST", `${base}/git/commits`, {
      message: "Update star list",
      tree: "new-tree",
      parents: ["head"],
      author: { name: "owner", email: "owner@example.com" },
      committer: { name: "owner", email: "owner@example.com" },
    }],
    ["PATCH", `${base}/git/refs/heads/release/main`, { sha: "commit", force: false }],
  ]);
});

test("an unchanged tree skips both the commit and branch update", async () => {
  const { request, calls } = gitApi("base");
  await publishFiles(request, "owner", "stars", "owner@example.com", files);
  assert.deepEqual(calls.map(([method]) => method), ["GET", "GET", "GET", "POST"]);
});

test("a concurrent branch update fails without a forced retry", async () => {
  const error = new Error("Update is not a fast forward");
  const { request, calls } = gitApi("new-tree", error);
  await assert.rejects(publishFiles(request, "owner", "stars", "owner@example.com", files), error);
  assert.deepEqual(calls.filter(([method]) => method === "PATCH").map(([, , body]) => body), [
    { sha: "commit", force: false },
  ]);
});
