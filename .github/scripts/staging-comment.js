// Shows staging progress on the `/staging` comment that started the run:
// a reaction for each stage and a status block appended under the comment's
// own text. Runs without a comment (workflow_dispatch) fall back to one bot
// comment on the PR. Used from actions/github-script:
//
//   const staging = require(`${process.env.GITHUB_WORKSPACE}/.staging-ci/.github/scripts/staging-comment.js`);
//   await staging.update({ github, context, core }, 'ready', { url, version, until });
//
// Stages: starting, ready, failed, stopped.

const STATUS_MARK = '<!-- staging-status -->';
const BOT_MARK = '<!-- ployball-staging -->';

const REACTIONS = { starting: 'eyes', ready: 'rocket', failed: 'confused' };

function runMark(context) {
  return `<!-- run:${context.runId} -->`;
}

function runLink(context) {
  const { owner, repo } = context.repo;
  return `[Run log](${context.serverUrl}/${owner}/${repo}/actions/runs/${context.runId})`;
}

function statusText(context, stage, info) {
  const log = runLink(context);
  switch (stage) {
    case 'starting':
      return `⏳ **Starting staging…** Usually ready in 10 to 15 minutes. ${log}`;
    case 'ready':
      return [
        `🚀 **Staging is up: ${info.url}**`,
        '',
        `Version \`${info.version}\` on a local ICP network (no mainnet canisters). ` +
          `Up until about ${info.until} UTC, or until staging is started for another PR. ` +
          `Each run starts with an empty game. ${log}`,
      ].join('\n');
    case 'failed':
      return `❌ **Staging failed to start.** ${log} · Comment \`/staging\` to try again.`;
    case 'stopped':
      // The link stays visible but struck through, so it reads as dead.
      return [
        ...(info.wasUp ? [`~~🚀 Staging was up: ${info.url}~~`, ''] : []),
        `⏹️ **Staging stopped.** It timed out, the PR closed, or staging was started for another PR. ` +
          `Comment \`/staging\` to start it again.`,
      ].join('\n');
    default:
      throw new Error(`unknown staging stage ${stage}`);
  }
}

// The comment's own text, without a status block an earlier run added.
function ownText(body) {
  const i = (body || '').indexOf(STATUS_MARK);
  return (i === -1 ? body || '' : body.slice(0, i)).trimEnd();
}

async function findBotComment(github, owner, repo, pr) {
  const comments = await github.paginate(github.rest.issues.listComments, { owner, repo, issue_number: pr });
  return comments.find((c) => c.body?.startsWith(BOT_MARK));
}

async function update({ github, context, core }, stage, info = {}) {
  const { owner, repo } = context.repo;
  const pr = Number(process.env.PR);
  const commentId = Number(process.env.STAGING_COMMENT_ID || 0);
  const status = `${STATUS_MARK}\n${runMark(context)}\n\n---\n${statusText(context, stage, info)}`;

  if (commentId) {
    const { data: comment } = await github.rest.issues.getComment({ owner, repo, comment_id: commentId });
    // Later stages only touch the comment while it still shows this run.
    if (stage !== 'starting' && !comment.body?.includes(runMark(context))) {
      core.info('The /staging comment shows another run; leaving it.');
      return;
    }
    await github.rest.issues.updateComment({
      owner, repo, comment_id: commentId, body: `${ownText(comment.body)}\n\n${status}`,
    });
    if (REACTIONS[stage]) {
      await github.rest.reactions.createForIssueComment({ owner, repo, comment_id: commentId, content: REACTIONS[stage] });
    }
    return;
  }

  // Started without a comment: keep one bot comment on the PR. The run
  // claims it when it starts, so later stages only replace their own status.
  const body = `${BOT_MARK}\n${status}`;
  const mine = await findBotComment(github, owner, repo, pr);
  if (!mine) {
    if (stage !== 'stopped') await github.rest.issues.createComment({ owner, repo, issue_number: pr, body });
  } else if (stage === 'starting' || mine.body.includes(runMark(context))) {
    await github.rest.issues.updateComment({ owner, repo, comment_id: mine.id, body });
  }
}

module.exports = { update };
