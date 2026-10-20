const repos = ['sadmann7/diceui', 'shadcnblocks/kibo', 'cosscom/ui', 'ibelick/prompt-kit', 'magicuidesign/magicui', 'imskyleen/animate-ui', 'intentui/intentui'];
await Promise.all(repos.map(async repo => {
  try {
    const r = await fetch(`https://api.github.com/repos/${repo}/git/trees/main?recursive=1`, {signal: AbortSignal.timeout(20000)});
    const j = await r.json();
    const paths = j.tree?.map(x => x.path).filter(p => /(?:stepper|number-field|autocomplete|tree|combobox|prompt-input|message|number-ticker|border-beam|shimmer-button|accordion|button|LICENSE|LICENCE)/i.test(p) && /(?:tsx|json|md)$/.test(p) && !/example|demo|pattern|block|preview|test|mdx|stories/.test(p));
    console.log(JSON.stringify({repo, status:r.status, paths: paths?.slice(0,60), error:j.message}));
  } catch(e) { console.log(JSON.stringify({repo, error:e.message})); }
}));
