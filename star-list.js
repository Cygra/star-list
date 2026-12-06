const fs = require("node:fs/promises");

const TOPIC_SVG_PATH = "topTopics.svg";

const createGitHubClient = (token) => async (method, path, body) => {
  const url = `https://api.github.com${path}`;
  let response;
  try {
    response = await fetch(url, {
      method,
      headers: {
        Accept: "application/vnd.github+json",
        ...(token && { Authorization: `Bearer ${token}` }),
        ...(body && { "Content-Type": "application/json" }),
      },
      body: body && JSON.stringify(body),
      signal: AbortSignal.timeout(30000),
    });
  } catch (error) {
    throw new Error(`${method} ${url}: ${error.message}`, { cause: error });
  }
  if (!response.ok) {
    const detail = await response.json().catch(() => ({}));
    throw new Error(`${method} ${url} (HTTP ${response.status}): ${detail?.message || response.statusText}`);
  }
  return response.json();
};

const getFullList = async (request, user) => {
  const list = [];
  for (let page = 1; ; page++) {
    const result = await request("GET", `/users/${encodeURIComponent(user)}/starred?per_page=100&page=${page}`);

    // An authenticated request can include repositories that must stay private.
    list.push(...result.filter((repo) => !repo.private && repo.visibility !== "internal"));
    if (result.length < 100) {
      return list;
    }
  }
};

const getDisplay = ({
  full_name,
  html_url,
  description,
  stargazers_count,
  topics,
}) => {
  const result = [
    `- [${full_name}](${html_url})`,
    `  - \u2B50: ${stargazers_count.toLocaleString()}`,
    `  - \uD83D\uDCD6: ${description ?? ""}`,
  ];
  if (topics.length) {
    result.push(
      `  - \uD83D\uDCA1: ${topics.map((it) => `\`${it}\``).join(" ")}`
    );
  }

  return result.join("\n") + "\n";
};

const colors = [
  "#73d13d",
  "#ffc53d",
  "#ffec3d",
  "#bae637",
  "#ff4d4f",
  "#ff7a45",
  "#9254de",
  "#ffa940",
  "#36cfc9",
  "#40a9ff",
  "#f759ab",
  "#597ef7",
];

const generateSvg = async (topTopics) => {
  let bar = "",
    topics = "";
  const total = topTopics.reduce((acc, cur) => acc + cur[1], 0);
  topTopics.forEach(([topic, count], i) => {
    const color = colors[i % colors.length];
    const percent = ((count * 100) / total).toFixed(2);

    bar += `<span style="background-color: ${color}; width: ${percent}%;" class="progress-item"></span>`;
    topics += `
<li>
  <svg xmlns="http://www.w3.org/2000/svg" class="octicon" style="fill: ${color};" viewBox="0 0 16 16" version="1.1" width="16" height="16">
    <path fill-rule="evenodd" d="M8 4a4 4 0 100 8 4 4 0 000-8z"></path>
  </svg>
  <span class="topic">${topic}</span>
  <span class="count">${count}</span>
</li>`;
  });
  const template = await fs.readFile("./templates/topics.svg", "utf8");
  return template.replace("{{ bar }}", bar).replace("{{ topics }}", topics);
};

const generateFiles = async (list, user, readmePath, siteDataPath) => {
  const largest = [...list]
    .sort((a, b) => b.stargazers_count - a.stargazers_count)
    .slice(0, 3);
  const topics = new Map();
  for (const repo of list) {
    for (const topic of repo.topics) {
      topics.set(topic, (topics.get(topic) ?? 0) + 1);
    }
  }
  const topTopics = [...topics].sort(([, a], [, b]) => b - a).slice(0, 20);

  const readme = [
    `# All repos starred by ${user}`,
    ``,
    `## Create your own star-list: `,
    `- fork this repo`,
    `- generate a [Github Personal Access Token](https://github.com/settings/tokens) with \`repo\` scope, config it as \`pat\` in settings - secrets - actions`,
    `- change \`user\` \`email\` \`repo\` \`file\` in .github/workflows/main.yml to your info`,
    `- Run workflow manually to flush the data`,
    ``,
    `## Contents:`,
    `- [Repo with the most stars](#repo-with-the-most-stars)`,
    `- [Top 20 topics](#top-20-topics)`,
    `- [The whole list](#the-whole-list)`,
    ``,
    `## Repo with the most stars:`,
    ``,
    ...largest.map(getDisplay),
    ``,
    `## Top 20 topics:`,
    ``,
    `![](./${TOPIC_SVG_PATH})`,
    ``,
    `## The whole list: `,
    ``,
    ...list.map(getDisplay),
  ].join("\n");

  const files = {
    [TOPIC_SVG_PATH]: await generateSvg(topTopics),
    [readmePath]: readme,
  };
  if (siteDataPath) {
    const entries = list.map((repo) => JSON.stringify({
      name: repo.full_name,
      description: repo.description,
      stars: repo.stargazers_count,
      language: repo.language,
      topics: repo.topics,
      archived: repo.archived,
    }));
    files[siteDataPath] = `{\n  "user": ${JSON.stringify(user)},\n  "repositories": [\n${entries.map((entry) => `    ${entry}`).join(",\n")}\n  ]\n}\n`;
  }
  return files;
};

const publishFiles = async (request, user, repo, email, files) => {
  const repository = `/repos/${encodeURIComponent(user)}/${encodeURIComponent(repo)}`;
  const { default_branch: branch } = await request("GET", repository);
  const ref = `heads/${branch.split("/").map(encodeURIComponent).join("/")}`;
  const { object: { sha: head } } = await request("GET", `${repository}/git/ref/${ref}`);
  const { tree: { sha: baseTree } } = await request("GET", `${repository}/git/commits/${head}`);
  const { sha: tree } = await request("POST", `${repository}/git/trees`, {
    base_tree: baseTree,
    tree: Object.entries(files).map(([path, content]) => ({
      path, content, mode: "100644", type: "blob",
    })),
  });
  if (tree === baseTree) {
    return;
  }

  const identity = { name: user, email };
  const { sha: commit } = await request("POST", `${repository}/git/commits`, {
    message: "Update star list",
    tree,
    parents: [head],
    author: identity,
    committer: identity,
  });
  await request("PATCH", `${repository}/git/refs/${ref}`, { sha: commit, force: false });
  return commit;
};

module.exports = { createGitHubClient, getFullList, generateFiles, publishFiles };
