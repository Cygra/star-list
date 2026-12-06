const core = require("@actions/core");
const fs = require("node:fs/promises");
const { createGitHubClient, getFullList, generateFiles, publishFiles } = require("./star-list");

const main = async () => {
  const dev = process.env.ENV === "dev";
  const token = core.getInput("pat", { required: !dev });
  const user = core.getInput("user") || process.env.GH_USER;
  const readmePath = dev ? "README.md" : core.getInput("file", { required: true });
  const request = createGitHubClient(token);
  const list = await getFullList(request, user);
  const siteDataPath = core.getInput("site-data");
  const files = await generateFiles(list, user, readmePath, siteDataPath);

  if (dev) {
    for (const [path, content] of Object.entries(files)) {
      await fs.writeFile(path, content);
    }
    console.log("Generated README.md and topTopics.svg.");
    return;
  }

  const repo = core.getInput("repo", { required: true });
  const email = core.getInput("email", { required: true });
  const commit = await publishFiles(request, user, repo, email, files);
  console.log(commit ? `Published star list in ${commit}.` : "Generated files are already up to date.");
};

main().catch((error) => core.setFailed(error.message));
