# Deploying Chart Makeover

The site is built by Netlify from this repo (`netlify.toml`): `npm run build` publishes `dist/`, and the functions in `netlify/functions/` serve `/api/*`. Environment variables: `ANTHROPIC_API_KEY` and `CM_ACCESS_CODE` (never committed).

## Netlify Forms: student feedback (CM-13, spec §9.0)

Before the slide, each student sends one point of feedback to the Netlify form `chart-makeover-feedback`. Netlify finds the form from the hidden copy in `index.html` at build time.

1. Before the first deploy that adds the form (app 1.2): in the Netlify site, **Site configuration → Forms → Enable form detection**.
2. Deploy, then check that `chart-makeover-feedback` appears under **Forms**.
3. Optional: under **Forms → Form notifications**, add an email notification to get each submission.

The form stores each student's name and student ID in Netlify, with their feedback.
