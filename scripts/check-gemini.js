import {generateDayReview} from '../lib/day-review.js'

const {status} = await generateDayReview({
  code: 'DEMO', kind: 'Equity', setup: 'Opening range breakout',
  entry: 100, stop: 99, target: 102, plannedLoss: 100
})
const messages = {
  ready: 'Gemini returned a valid paper trade review.',
  disabled: 'Set GEMINI_API_KEY in .env.local or your shell environment.',
  credentials: 'Gemini rejected the API key or its permissions. Check the key in Google AI Studio.',
  model: 'Gemini could not use the configured model. Check GEMINI_MODEL and the project’s model access.',
  quota: 'The Gemini API quota or rate limit was reached. Check the project’s limits in Google AI Studio.',
  unavailable: 'Gemini did not return a usable review. Check connectivity and the Gemini API status.'
}
if (status === 'ready') {
  console.log(messages.ready)
} else {
  console.error(messages[status])
  process.exitCode = 1
}
