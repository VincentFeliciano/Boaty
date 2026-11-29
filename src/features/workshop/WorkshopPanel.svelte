<script lang="ts">
  // Library → Workshop: the print queue, filament spools, maintenance reminders and notifications.
  import Icon from '../../components/Icon.svelte'
  import { fmtBytes } from '../../app/format'
  import { bar, fmtTime } from '../printers/status.svelte'
  import { history } from '../history/history.svelte'
  import {
    addMaintenance,
    addSpool,
    maintenanceDone,
    maintenanceStatus,
    removeMaintenance,
    removeSpool,
    setActiveSpool,
    setNotify,
    spoolLeft,
    testPhone,
    updateMaintenance,
    updateSpool,
    workshop,
  } from './workshop.svelte'
  import { loadLeftovers, makeVideo, setEvery, setTimelapse, tl } from './timelapse.svelte'
  import { onMount } from 'svelte'

  onMount(() => void loadLeftovers())
  const camPrinters = $derived(bar.printers.filter((p) => p.kind === 'octoprint' || p.kind === 'moonraker'))

  const fdmPrinters = $derived(bar.printers.filter((p) => p.kind !== 'serial' && p.kind !== 'elegoo'))
  let sendTo = $state<Record<string, string>>({})
  let startNow = $state(true)
  let sending = $state<string | null>(null)
  let queueMsg = $state<{ ok: boolean; text: string } | null>(null)

  async function send(id: string) {
    const printerId = sendTo[id] ?? fdmPrinters[0]?.id
    if (!printerId) return
    sending = id
    queueMsg = null
    try {
      const r = await window.api.queue.send(id, printerId, startNow)
      queueMsg = { ok: r.ok, text: r.detail }
    } catch (err) {
      queueMsg = { ok: false, text: (err as Error).message }
    } finally {
      sending = null
    }
  }

  // New spool form
  let sp = $state({ name: '', material: 'PLA', color: '#f5c400', totalG: 1000, price: 20 })
  function saveSpool(e: SubmitEvent) {
    e.preventDefault()
    if (!sp.name.trim()) return
    addSpool({ ...sp, name: sp.name.trim().slice(0, 80) })
    sp = { ...sp, name: '' }
  }

  let mt = $state({ task: '', every: 100, printer: '' })
  function saveTask(e: SubmitEvent) {
    e.preventDefault()
    addMaintenance(mt.task, Number(mt.every), mt.printer)
    mt = { ...mt, task: '' }
  }
  const printerNames = $derived([...new Set([...bar.printers.map((p) => p.name), ...history.entries.map((e) => e.printer).filter(Boolean)])])

  let phoneMsg = $state('')
  async function tryPhone() {
    phoneMsg = 'Sending…'
    const r = await testPhone()
    phoneMsg = r.ok ? 'Sent: check your phone.' : r.detail
  }
</script>

<div class="workshop">
  <section>
    <h3>Print queue <span class="mono dim">{workshop.queue.length}</span></h3>
    {#if workshop.queue.length}
      <ol class="queue">
        {#each workshop.queue as q, i (q.id)}
          <li>
            <span class="n mono">{i + 1}</span>
            <div class="what">
              <b>{q.name}</b>
              <span class="dim mono">{fmtTime(q.seconds)} · {q.grams !== null ? `${q.grams.toFixed(0)} g` : '—'} · {fmtBytes(q.size)}</span>
            </div>
            <button class="icon-btn" title="Move up" aria-label="Move up" disabled={i === 0} onclick={() => window.api.queue.move(q.id, -1)}>↑</button>
            <button class="icon-btn" title="Move down" aria-label="Move down" disabled={i === workshop.queue.length - 1} onclick={() => window.api.queue.move(q.id, 1)}>↓</button>
            {#if fdmPrinters.length}
              <select aria-label="Printer" value={sendTo[q.id] ?? fdmPrinters[0]?.id} onchange={(e) => (sendTo[q.id] = e.currentTarget.value)}>
                {#each fdmPrinters as p}<option value={p.id}>{p.name}</option>{/each}
              </select>
              <button class="ghost" disabled={sending !== null} onclick={() => send(q.id)}>
                {#if sending === q.id}<span class="spinner"></span>{:else}<Icon name="send" size={13} />{/if}Send
              </button>
            {/if}
            <button class="icon-btn" title="Remove from the queue" aria-label="Remove" onclick={() => window.api.queue.remove(q.id)}><Icon name="trash" size={14} /></button>
          </li>
        {/each}
      </ol>
      <label class="check"><input type="checkbox" bind:checked={startNow} /> Start printing after upload</label>
      {#if !fdmPrinters.length}<p class="hint">Add a network printer (Slice → Print → Printers) to send from the queue. You can still save the files from the Slice panel.</p>{/if}
      {#if queueMsg}<p class={queueMsg.ok ? 'ok' : 'err'}>{queueMsg.text}</p>{/if}
    {:else}
      <p class="hint">Slice something and press “Add to queue” to line up prints. When a printer finishes, Boaty tells you what’s next; clear the bed and send it from here.</p>
    {/if}
  </section>

  <section>
    <h3>Filament spools</h3>
    {#if workshop.spools.length}
      <div class="spools">
        {#each workshop.spools as s (s.id)}
          {@const left = spoolLeft(s)}
          <div class="spool" class:on={workshop.activeSpool === s.id}>
            <span class="swatch" style:background={s.color}></span>
            <div class="what">
              <input class="name" value={s.name} aria-label="Spool name" onchange={(e) => updateSpool(s.id, { name: e.currentTarget.value.slice(0, 80) })} />
              <span class="dim">{s.material}</span>
              <div class="meter"><i style:width={`${Math.min(100, (left / s.totalG) * 100)}%`} class:low={left < s.totalG * 0.1}></i></div>
              <span class="mono small">{left.toFixed(0)} g left of {s.totalG} g{s.price ? ` · ${((s.price / s.totalG) * 1000).toFixed(2)}/kg` : ''}</span>
            </div>
            <label class="used">Used <input type="number" min="0" step="1" value={Math.round(s.usedG)} onchange={(e) => updateSpool(s.id, { usedG: Number(e.currentTarget.value) })} /> g</label>
            {#if workshop.activeSpool === s.id}
              <span class="pill">In the printer</span>
            {:else}
              <button class="ghost" onclick={() => setActiveSpool(s.id)}>Load</button>
            {/if}
            <button class="icon-btn" title="Remove spool" aria-label="Remove spool" onclick={() => removeSpool(s.id)}><Icon name="trash" size={14} /></button>
          </div>
        {/each}
      </div>
      <p class="hint">Each print Boaty saves or sends takes its filament off the spool that’s loaded.</p>
    {/if}
    <form class="row" onsubmit={saveSpool}>
      <input placeholder="New spool, e.g. Elegoo PLA black" bind:value={sp.name} maxlength="80" aria-label="Spool name" />
      <select bind:value={sp.material} aria-label="Material">
        {#each ['PLA', 'PETG', 'ABS', 'ASA', 'TPU', 'PA', 'PC', 'Other'] as m}<option>{m}</option>{/each}
      </select>
      <input type="color" bind:value={sp.color} aria-label="Colour" />
      <label class="small">g <input type="number" min="50" max="10000" step="50" bind:value={sp.totalG} /></label>
      <label class="small">price <input type="number" min="0" step="0.5" bind:value={sp.price} /></label>
      <button class="ghost" type="submit" disabled={!sp.name.trim()}><Icon name="plus" size={13} />Add</button>
    </form>
  </section>

  <section>
    <h3>Maintenance</h3>
    <ul class="tasks">
      {#each workshop.maintenance as m (m.id)}
        {@const st = maintenanceStatus(m, history.entries)}
        <li class:due={st.due}>
          <div class="what">
            <b>{m.task}</b>
            <span class="dim small">
              every <input type="number" min="1" step="1" value={m.everyHours} aria-label="Every how many hours" onchange={(e) => updateMaintenance(m.id, { everyHours: Number(e.currentTarget.value) })} /> print hours{m.printer ? ` on ${m.printer}` : ''}
              · {st.due ? `due (${st.used.toFixed(0)} h since last time)` : `${st.left.toFixed(0)} h to go`}
            </span>
          </div>
          <button class="ghost" onclick={() => maintenanceDone(m.id)}><Icon name="check" size={13} />Done</button>
          <button class="icon-btn" title="Remove" aria-label="Remove task" onclick={() => removeMaintenance(m.id)}><Icon name="trash" size={14} /></button>
        </li>
      {/each}
    </ul>
    <p class="hint">Print hours come from your print history (prints Boaty saved or sent).</p>
    <form class="row" onsubmit={saveTask}>
      <input placeholder="New task, e.g. Replace PTFE tube" bind:value={mt.task} maxlength="200" aria-label="Task" />
      <label class="small">every <input type="number" min="1" step="10" bind:value={mt.every} /> h</label>
      <select bind:value={mt.printer} aria-label="Printer">
        <option value="">Any printer</option>
        {#each printerNames as n}<option value={n}>{n}</option>{/each}
      </select>
      <button class="ghost" type="submit" disabled={!mt.task.trim()}><Icon name="plus" size={13} />Add</button>
    </form>
  </section>

  <section>
    <h3>Timelapse</h3>
    {#if camPrinters.length}
      {#each camPrinters as p}
        <label class="check">
          <input type="checkbox" checked={tl.printers.includes(p.id)} onchange={(e) => setTimelapse(p.id, e.currentTarget.checked)} />
          Record {p.name}'s webcam during each print{tl.active[p.id] ? ` · recording now, ${tl.active[p.id]!.frames} frames` : ''}
        </label>
      {/each}
      <label class="check">A picture every <input type="number" min="5" max="600" step="5" value={tl.every} onchange={(e) => setEvery(Number(e.currentTarget.value))} style="width: 64px" /> seconds; the video plays them at 30 per second.</label>
    {:else}
      <p class="hint">Add an OctoPrint or Klipper (Moonraker) printer with a webcam to record timelapses.</p>
    {/if}
    {#if tl.making}<p class="hint"><span class="spinner"></span> Making {tl.making.name}: {tl.making.done} / {tl.making.total} frames…</p>{/if}
    {#if tl.error}<p class="err">{tl.error}</p>{/if}
    {#each tl.leftovers as l}
      <div class="row">
        <span class="small">Unfinished recording from {new Date(l.at).toLocaleString()} · {l.frames} frames</span>
        <button class="ghost" disabled={!!tl.making} onclick={() => makeVideo(l.id, `timelapse ${new Date(l.at).toISOString().slice(0, 10)}`)}>Make the video</button>
        <button class="icon-btn" title="Delete the stills" aria-label="Delete the stills" onclick={async () => { await window.api.timelapse.discard(l.id); void loadLeftovers() }}><Icon name="trash" size={14} /></button>
      </div>
    {/each}
    {#if tl.videos.length}
      <ul class="events">
        {#each tl.videos as v}<li><button class="link" onclick={() => window.api.timelapse.reveal(v.path)}>{v.name}</button> <span class="dim mono">{(v.frames / 30).toFixed(1)} s · {new Date(v.at).toLocaleDateString()}</span></li>{/each}
      </ul>
      <p class="hint">Videos are saved in Documents/Boaty/Timelapses.</p>
    {/if}
  </section>

  <section>
    <h3>Notifications</h3>
    <label class="check"><input type="checkbox" checked={workshop.notify.desktop} onchange={(e) => setNotify({ desktop: e.currentTarget.checked })} /> Tell me on this computer when a print finishes or fails</label>
    <label class="check"><input type="checkbox" checked={workshop.notify.phone} onchange={(e) => setNotify({ phone: e.currentTarget.checked })} /> Also send it to my phone (with the free ntfy app)</label>
    {#if workshop.notify.phone}
      <div class="row">
        <input placeholder="Topic, e.g. boaty-7f3k9q" value={workshop.notify.topic} maxlength="64" aria-label="ntfy topic" onchange={(e) => setNotify({ topic: e.currentTarget.value.trim() })} />
        <input placeholder="Server (blank = ntfy.sh)" value={workshop.notify.server} aria-label="ntfy server" onchange={(e) => setNotify({ server: e.currentTarget.value.trim() })} />
        <button class="ghost" disabled={!workshop.notify.topic} onclick={tryPhone}>Send a test</button>
      </div>
      <p class="hint">Install ntfy on your phone and subscribe to the same topic. Anyone who knows the topic can read it, so pick something hard to guess. Only the printer’s name and the message are sent. {phoneMsg}</p>
    {/if}
    <p class="hint">Boaty checks your network printers every few seconds while it is open, even minimised.</p>
    {#if workshop.events.length}
      <ul class="events">{#each workshop.events as ev}<li><span class="mono dim">{new Date(ev.at).toLocaleTimeString()}</span> {ev.text}</li>{/each}</ul>
    {/if}
  </section>
</div>

<style>
  .workshop {
    display: flex;
    flex-direction: column;
    gap: 18px;
    padding: 4px 2px 24px;
    max-width: 920px;
  }
  section {
    border: 1px solid var(--border);
    border-radius: var(--r-md, 10px);
    padding: 12px 14px;
  }
  h3 {
    margin: 0 0 10px;
    font-size: 13px;
    display: flex;
    gap: 8px;
    align-items: baseline;
  }
  .dim {
    color: var(--faint);
  }
  .small {
    font-size: 11px;
  }
  .hint {
    font-size: 11px;
    color: var(--faint);
    margin: 6px 0;
    line-height: 1.4;
  }
  .ok {
    color: var(--ok);
    font-size: 12px;
  }
  .err {
    color: var(--danger, #ff5d5d);
    font-size: 12px;
  }
  .queue,
  .tasks,
  .events {
    list-style: none;
    margin: 0;
    padding: 0;
  }
  .queue li,
  .tasks li,
  .spool {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 6px 0;
    border-bottom: 1px solid var(--border);
    font-size: 12px;
  }
  .what {
    flex: 1;
    min-width: 0;
    display: flex;
    flex-direction: column;
    gap: 2px;
  }
  .n {
    width: 18px;
    color: var(--accent);
  }
  .tasks li.due b {
    color: var(--accent);
  }
  .tasks input[type='number'] {
    width: 54px;
  }
  .swatch {
    width: 22px;
    height: 22px;
    border-radius: 50%;
    border: 1px solid var(--border-strong);
    flex: none;
  }
  .spool.on {
    background: rgba(var(--accent-rgb), 0.06);
  }
  .name {
    background: transparent;
    border: 1px solid transparent;
    color: var(--text);
    font: inherit;
    font-weight: 600;
    padding: 1px 2px;
  }
  .name:hover,
  .name:focus {
    border-color: var(--border-strong);
  }
  .meter {
    height: 4px;
    border-radius: 2px;
    background: var(--border);
    overflow: hidden;
    max-width: 260px;
  }
  .meter i {
    display: block;
    height: 100%;
    background: var(--accent);
  }
  .meter i.low {
    background: var(--danger, #ff5d5d);
  }
  .used input {
    width: 64px;
  }
  .pill {
    font-size: 10px;
    padding: 2px 6px;
    border-radius: 10px;
    border: 1px solid var(--neon-line);
    color: var(--accent);
  }
  .row {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
    align-items: center;
    margin-top: 8px;
  }
  .row input:not([type]),
  .row input[placeholder] {
    flex: 1;
    min-width: 160px;
  }
  input,
  select {
    height: 28px;
    border-radius: 6px;
    border: 1px solid var(--border-strong);
    background: var(--bg);
    color: var(--text);
    font: inherit;
    font-size: 12px;
    padding: 0 6px;
    box-sizing: border-box;
  }
  input[type='color'] {
    width: 34px;
    padding: 2px;
  }
  label.small input {
    width: 70px;
  }
  .check {
    display: flex;
    gap: 6px;
    align-items: center;
    font-size: 12px;
    margin: 4px 0;
  }
  .check input {
    height: auto;
    accent-color: var(--accent);
  }
  .events {
    margin-top: 8px;
    font-size: 11px;
    color: var(--muted);
  }
  .ghost {
    height: 28px;
    font-size: 12px;
  }
</style>
