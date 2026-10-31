// AI coach: turns Stockfish facts into a short explanation in Italian. The model never decides the chess:
// it only rewords what the engine found. Backends: local Ollama (default, free, offline) or Claude API.
import Anthropic from './lib/anthropic.js';
import { store } from './store.js';

export const COACH_DEFAULTS = { backend: 'ollama', model: 'qwen3.5:4b', claudeModel: 'claude-opus-5-5', apiKey: '' };
export const getCoach = () => ({ ...COACH_DEFAULTS, ...(store.get('coach') || {}) });
export const setCoach = patch => store.set('coach', { ...getCoach(), ...patch });

const SYSTEM = 'Sei un allenatore di scacchi che spiega in italiano a un giocatore amatoriale. ' +
  'Usa SOLO i fatti forniti dal motore Stockfish: non inventare mosse, minacce, pezzi o varianti che non sono nei fatti. ' +
  'Rispondi in 2-4 frasi brevi, tono diretto e incoraggiante, senza elenchi né titoli. Scrivi le mosse in notazione algebrica come nei fatti.';

// Private Ollama server started at login by ~/Library/LaunchAgents/com.arrocco.ollama.plist (port 11435, extension
// origins allowed): nothing to open by hand, and Ollama.app's own server (11434) is left alone.
const OLLAMA = 'http://127.0.0.1:11435';

export async function ollamaModels() {
  const r = await fetch(OLLAMA + '/api/tags');
  return (await r.json()).models.map(m => m.name);
}

// Load the local model in the background (~20 s on an 8 GB Mac; then ~5 s per answer). Never during a Stockfish
// analysis: with ~5 GB taken by the model, Stockfish failed to start. Unloaded after 5 idle minutes.
export function warmUp() {
  const c = getCoach();
  if (c.backend !== 'ollama') return;
  fetch(OLLAMA + '/api/generate', { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ model: c.model, keep_alive: '5m', options: { num_ctx: 4096 } }) }).catch(() => {});
}

export async function ask(facts, system = SYSTEM) {
  const c = getCoach();
  if (c.backend === 'ollama') {
    let r;
    // If the service was restarted (launchd brings it back within ~10 s), try again before giving up.
    for (const wait of [0, 4000, 12000]) {
      await new Promise(ok => setTimeout(ok, wait));
      try {
        r = await fetch(OLLAMA + '/api/chat', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ model: c.model, stream: false, think: false, options: { temperature: 0.1, num_ctx: 4096 }, keep_alive: '5m', // small context: fits 8 GB Macs
            messages: [{ role: 'system', content: system }, { role: 'user', content: facts }] }),
        });
        break;
      } catch { /* retry */ }
    }
    if (!r) throw new Error('Il coach locale non risponde: riprova tra un minuto (servizio com.arrocco.ollama, vedi lascito).');
    if (r.status === 403) throw new Error('Il coach locale rifiuta l’estensione (OLLAMA_ORIGINS, vedi lascito).');
    if (!r.ok) throw new Error(`Ollama: errore ${r.status} (il modello “${c.model}” è installato?)`);
    return (await r.json()).message.content.trim();
  }
  if (c.backend === 'claude') {
    if (!c.apiKey) throw new Error('Inserisci la tua API key di Claude nelle impostazioni (⚙).');
    const client = new Anthropic({ apiKey: c.apiKey, dangerouslyAllowBrowser: true });
    try {
      const res = await client.beta.messages.create({
        model: c.claudeModel, max_tokens: 4000, output_config: { effort: 'low' },
        betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default', // on a policy decline, retry on a fallback model
        system, messages: [{ role: 'user', content: facts }],
      });
      if (res.stop_reason === 'refusal') throw new Error('Il modello ha rifiutato la richiesta.');
      return res.content.filter(b => b.type === 'text').map(b => b.text).join('').trim();
    } catch (e) {
      if (e instanceof Anthropic.AuthenticationError) throw new Error('API key di Claude non valida.');
      if (e instanceof Anthropic.RateLimitError) throw new Error('Troppe richieste a Claude: riprova tra poco.');
      if (e instanceof Anthropic.APIError) throw new Error(`Claude: errore ${e.status}`);
      throw e;
    }
  }
  throw new Error('Il coach AI è disattivato: attivalo in ⚙.');
}
