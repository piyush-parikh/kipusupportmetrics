import { useState, useEffect, useMemo } from 'react'
import {
  getAllGroupGoals, upsertGroupGoal, deleteGroupGoal, endGroupGoal,
  applyGoalToTeams, getAllTeams, getAllMetricDefinitions, getMetricExclusions,
} from '../../lib/api'
import { buildExclusionIndex, isMetricApplicable } from '../../lib/metricApplicability'
import Modal from '../../components/Modal'
import DateInput from '../../components/DateInput'
import { formatDateUS } from '../../lib/format'
import { shiftDay, runsOn, overlaps, goalPhase, byStartDate, nextScheduledGoal } from '../../lib/goalPlan'
import { useAuth } from '../../lib/useAuth'
import { toMessage } from '../../lib/errors'

// APT-145: the Goals page is one grid — metrics down the side, teams across the
// top — showing the goal each team is running today. Clicking a value opens the
// same Add/Edit Goal form the page has always used.
//
// APT-157: clicking a cell now opens that team-and-metric's whole timeline —
// what ran before, what is running now, and what is booked to start later —
// and goals can be added for a set period with a start and an end date. A goal
// dated in the future used to be invisible until the day it took over.

function todayISO() {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

function goalText(value, unitType) {
  if (value === null || value === undefined) return '—'
  const n = Number(value)
  return unitType === 'percent' ? `${n}%` : String(n)
}

export default function AdminGoals() {
  const { isAdmin } = useAuth()
  const [goals, setGoals]     = useState([])
  const [teams, setTeams]     = useState([])
  const [metrics, setMetrics] = useState([])
  // APT-155: stored "this metric does not apply to this team" choices
  const [exclusionRows, setExclusionRows] = useState([])
  const [loading, setLoading] = useState(true)
  const [error, setError]     = useState('')
  const [editing, setEditing] = useState(null)
  const [saving, setSaving]   = useState(false)
  const [schedule, setSchedule] = useState(null) // APT-157: one cell's goals over time
  const [adding, setAdding]   = useState(null)   // the Add Goal panel
  const [notice, setNotice]   = useState('')

  const today = useMemo(() => todayISO(), [])

  const load = () => {
    setLoading(true)
    Promise.all([getAllGroupGoals(), getAllTeams(), getAllMetricDefinitions(), getMetricExclusions()])
      .then(([g, t, m, exclusions]) => {
        setGoals(g); setTeams(t); setMetrics(m); setExclusionRows(exclusions)
      })
      .catch((e) => setError(toMessage(e)))
      .finally(() => setLoading(false))
  }

  useEffect(() => { load() }, [])

  // A message left behind by the Teams page after copying goals to a new team
  useEffect(() => {
    try {
      const msg = localStorage.getItem('ktp_goals_notice')
      if (msg) { setNotice(msg); localStorage.removeItem('ktp_goals_notice') }
    } catch { /* storage unavailable — no notice, nothing else affected */ }
  }, [])

  const activeMetrics = useMemo(() => metrics.filter((m) => m.active), [metrics])
  const exclusionIndex = useMemo(() => buildExclusionIndex(exclusionRows), [exclusionRows])

  // Teams with has_goals turned off are hidden. The column is optional: until a
  // Supabase admin adds it, every active team is shown.
  const teamCols = useMemo(
    () => teams.filter((t) => t.active && t.has_goals !== false),
    [teams],
  )

  // goals running today, keyed metric:team — more than one means a clash
  const grid = useMemo(() => {
    const map = {}
    goals.filter((g) => runsOn(g, today)).forEach((g) => {
      const key = `${g.metric_id}:${g.group_id}`
      if (!map[key]) map[key] = []
      map[key].push(g)
    })
    return map
  }, [goals, today])

  const clashCount = useMemo(
    () => Object.values(grid).filter((list) => list.length > 1).length,
    [grid],
  )

  // APT-157: every goal for a cell, not only the one running today, so the
  // timeline can show what came before and what is booked to start later
  const cellGoals = useMemo(() => {
    const map = {}
    goals.forEach((g) => {
      const key = `${g.metric_id}:${g.group_id}`
      if (!map[key]) map[key] = []
      map[key].push(g)
    })
    Object.values(map).forEach((list) => list.sort(byStartDate))
    return map
  }, [goals])

  // Goals waiting to take over, counted for the banner. A team no longer on
  // the page (or a metric switched off) is left out, so the count always
  // matches what can actually be clicked into.
  const scheduledCount = useMemo(() => {
    const visible = new Set()
    activeMetrics.forEach((m) => teamCols.forEach((t) => visible.add(`${m.id}:${t.id}`)))
    return goals.filter((g) =>
      visible.has(`${g.metric_id}:${g.group_id}`) && goalPhase(g, today) === 'scheduled').length
  }, [goals, activeMetrics, teamCols, today])

  const addingMetric = metrics.find((m) => String(m.id) === String(adding?.metric_id))

  // APT-155: in Add Goal, only teams the chosen metric applies to can be
  // ticked, and "Check all" works on those alone. With no metric chosen yet
  // every team is still offered, exactly as before.
  const addableTeamCols = teamCols.filter((t) =>
    !adding?.metric_id || isMetricApplicable(adding.metric_id, [t.id], exclusionIndex))
  const addCheckedCount = addableTeamCols
    .filter((t) => (adding?.teamIds ?? []).some((id) => String(id) === String(t.id))).length
  const addAllTicked = addableTeamCols.length > 0 && addCheckedCount === addableTeamCols.length

  // `from` remembers the timeline this was opened from, so saving or deleting
  // drops you back into it instead of closing everything
  const openGoal = (goal, from = null) =>
    setEditing({ ...goal, metrics_groups: undefined, metrics_definitions: undefined, __from: from })

  // APT-157: a further goal for the same team and metric, with its own start
  // and end date. Nothing is prefilled but the team, the metric and today's
  // date — the value is deliberately left blank so nothing is copied by
  // accident from the goal that is running.
  const openExtraGoal = (metric, team) => setEditing({
    group_id: team.id,
    metric_id: metric.id,
    goal_value: '',
    tolerance_value: '',
    effective_start_month: today,
    effective_end_month: '',
    active: true,
    __from: { metric, team },
  })

  // '+ Add Goal' starts with every team ticked; clicking a dash in the grid
  // starts with only that team, so a single cell is never rolled out by accident
  const openAdd = (metric, team) => setAdding({
    metric_id: metric?.id ?? '',
    goal_value: '',
    tolerance_value: '',
    start: today,
    teamIds: team ? [team.id] : teamCols.map((t) => t.id),
  })

  // APT-157: a cell with any history at all opens its timeline. A cell that has
  // never had a goal goes straight to Add, as it always has, so setting a
  // missing goal is still one click.
  const openCell = (metric, team) => {
    const all = cellGoals[`${metric.id}:${team.id}`] ?? []
    if (!all.length) {
      // Nothing to show a timeline for. A User has nothing to add either, so
      // their click simply does nothing rather than opening an empty window.
      if (isAdmin) openAdd(metric, team)
      return
    }
    setSchedule({ metric, team })
  }

  const saveAdd = async () => {
    // APT-155: a team this metric does not apply to never gets a goal, even if
    // it was ticked before the metric was chosen
    const chosenTeamIds = adding.teamIds.filter((id) =>
      isMetricApplicable(adding.metric_id, [id], exclusionIndex))
    if (!adding.metric_id || !chosenTeamIds.length) return
    setSaving(true)
    try {
      await applyGoalToTeams({
        metricId: adding.metric_id,
        goalValue: adding.goal_value,
        toleranceValue: adding.tolerance_value,
        startDate: adding.start || today,
        teamIds: chosenTeamIds,
        existing: goals,
      })
      const n = chosenTeamIds.length
      setNotice(`Goal applied to ${n} team${n === 1 ? '' : 's'}.`)
      setAdding(null)
      load()
    } catch (e) {
      setError(toMessage(e))
    } finally {
      setSaving(false)
    }
  }

  const save = async () => {
    setSaving(true)
    try {
      const payload = { ...editing }
      const from = payload.__from
      delete payload.__from          // page state only — never sent to the database
      payload.group_id = Number(payload.group_id)
      payload.metric_id = Number(payload.metric_id)
      payload.goal_value = payload.goal_value !== '' ? Number(payload.goal_value) : null
      payload.tolerance_value = payload.tolerance_value !== '' ? Number(payload.tolerance_value) : null
      if (!payload.effective_start_month) payload.effective_start_month = null
      if (!payload.effective_end_month) payload.effective_end_month = null

      // Saving a goal that covers the same dates as one already running is what
      // leaves a team with two goals for one metric and reports unable to
      // choose between them. Offer to close the old one rather than let it
      // happen quietly — but it stays the user's call.
      if (payload.active) {
        const clashing = goals.filter((g) =>
          g.id !== payload.id &&
          g.active &&
          Number(g.group_id) === payload.group_id &&
          Number(g.metric_id) === payload.metric_id &&
          overlaps(g, payload),
        )
        const closeable = payload.effective_start_month
          ? clashing.filter((g) => (g.effective_start_month ?? '') < payload.effective_start_month)
          : []

        if (closeable.length && closeable.length === clashing.length) {
          const teamName = teams.find((t) => t.id === payload.group_id)?.group_name ?? 'This team'
          const metricName = metrics.find((m) => m.id === payload.metric_id)?.metric_name ?? 'this metric'
          const endDate = shiftDay(payload.effective_start_month, -1)
          // APT-157: a goal with an end date only covers a period, so ending
          // the running goal leaves the team with nothing afterwards. Say so
          // rather than let it be discovered later.
          const gapWarning = payload.effective_end_month
            ? `\n\nNote: this new goal stops on ${formatDateUS(payload.effective_end_month)}. ` +
              `After that date ${teamName} would have no goal for ${metricName} until you add one.`
            : ''
          const ok = window.confirm(
            `${teamName} already has a goal running for ${metricName}.\n\n` +
            `End it on ${formatDateUS(endDate)} so this new goal takes over?${gapWarning}\n\n` +
            `OK — the old goal ends the day before this one starts. Past reports are not changed.\n` +
            `Cancel — both goals are kept, and reports will not know which to use.`,
          )
          if (ok) for (const g of closeable) await endGroupGoal(g.id, endDate)
        } else if (clashing.length) {
          window.alert(
            `Heads up: this team will have ${clashing.length + 1} goals running for this metric at the same time, ` +
            `and reports cannot tell which to use.\n\nThe Goals page will flag it with a ⚠ so you can sort it out.`,
          )
        }
      }

      await upsertGroupGoal(payload)
      setEditing(null)
      // APT-157: back to the timeline it was opened from, so the goal just
      // saved can be seen in place
      if (from) setSchedule({ metric: from.metric, team: from.team })
      load()
    } catch (e) {
      setError(toMessage(e))
    } finally {
      setSaving(false)
    }
  }

  const deleteGoal = async (id) => {
    if (!window.confirm('Permanently delete this goal? This cannot be undone.')) return
    const from = editing?.__from
    try {
      await deleteGroupGoal(id)
      setEditing(null)
      if (from) setSchedule({ metric: from.metric, team: from.team })
      load()
    } catch (e) {
      setError(toMessage(e))
    }
  }

  return (
    <div className="page">
      <div className="page-header" style={{ display: 'flex', alignItems: 'flex-start', gap: 12 }}>
        <div style={{ flex: 1 }}>
          <h1 className="page-title">Goals</h1>
          <p className="page-subtitle">
            Goals running today. Click any cell to see its full history and anything due to start later.
          </p>
        </div>
        {isAdmin && <button className="btn btn-primary" onClick={() => openAdd(null, null)}>+ Add Goal</button>}
      </div>

      {error && <div className="error-msg">{error}</div>}
      {!isAdmin && <div className="view-only-note">View only. Ask an administrator to make changes.</div>}

      {notice && (
        <div style={{ display: 'flex', alignItems: 'center', gap: 12, background: '#eef4ff', border: '1px solid #c7d9f7', borderRadius: 6, padding: '10px 14px', fontSize: 13, marginBottom: 12 }}>
          <span style={{ flex: 1 }}>{notice}</span>
          <button className="btn btn-sm btn-secondary" onClick={() => setNotice('')}>Dismiss</button>
        </div>
      )}

      {/* APT-157: a goal dated in the future used to be invisible until the day
          it started, so there was no way to tell it had saved */}
      {scheduledCount > 0 && (
        <div style={{ background: '#eef4ff', border: '1px solid #c7d9f7', borderRadius: 6, padding: '10px 14px', fontSize: 13, marginBottom: 12 }}>
          <strong>{scheduledCount} goal{scheduledCount === 1 ? ' is' : 's are'} set to start later.</strong>{' '}
          Cells marked <span style={{ color: '#2563eb', fontWeight: 700 }}>•</span> have a goal waiting to take over.
          Click one to see the date it begins.
        </div>
      )}

      {clashCount > 0 && (
        <div style={{ background: '#fff4e5', border: '1px solid #f3cf9a', borderRadius: 6, padding: '10px 14px', fontSize: 13, marginBottom: 12 }}>
          <strong>{clashCount} goal{clashCount === 1 ? ' needs' : 's need'} attention.</strong>{' '}
          A team has more than one goal running for the same metric, so reports cannot tell which to use.{' '}
          {isAdmin ? 'Click the ⚠ cells below to sort them out.' : 'An administrator needs to sort them out.'}
        </div>
      )}

      {loading ? <div className="loading">Loading...</div> : (
        teamCols.length === 0 || activeMetrics.length === 0 ? (
          <div className="empty-state">
            <h3>Nothing to show yet</h3>
            <p>Goals appear once there is at least one active team and one active metric.</p>
          </div>
        ) : (
          <div className="table-wrap" style={{ overflowX: 'auto' }}>
            <table style={{ minWidth: 640 }}>
              <thead>
                <tr>
                  <th style={{ position: 'sticky', left: 0, background: '#f7f8fa', zIndex: 2, minWidth: 210 }}>Metric</th>
                  {teamCols.map((t) => (
                    <th key={t.id} style={{ textAlign: 'center', whiteSpace: 'nowrap' }}>{t.group_name}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {activeMetrics.map((m) => (
                  <tr key={m.id}>
                    <td style={{ position: 'sticky', left: 0, background: '#fff', zIndex: 1, fontWeight: 500 }}>
                      {m.metric_name}
                    </td>
                    {teamCols.map((t) => {
                      const list = grid[`${m.id}:${t.id}`] ?? []
                      const g = list[0]
                      const clash = list.length > 1
                      // APT-155: this team does not have this metric, so there
                      // is no goal to set for it
                      if (!isMetricApplicable(m.id, [t.id], exclusionIndex)) {
                        return (
                          <td key={t.id} style={{ textAlign: 'center', padding: 0 }}>
                            <div
                              title="Not applicable to this team"
                              style={{ padding: '9px 6px', color: '#c3c9d2', fontStyle: 'italic', cursor: 'help' }}
                            >
                              n/a
                            </div>
                          </td>
                        )
                      }
                      // APT-157: a goal booked to start later shows as a dot
                      // beside the running value — or, where the team has no
                      // goal yet, as the upcoming value itself, so a goal
                      // dated in the future is never invisible
                      const next = nextScheduledGoal(cellGoals[`${m.id}:${t.id}`] ?? [], today)
                      const nextNote = next
                        ? `A goal of ${goalText(next.goal_value, m.unit_type)} starts on ${formatDateUS(next.effective_start_month)}.`
                        : ''
                      const title = [
                        clash ? `${list.length} goals are running for this metric`
                          : g ? `Goal ${goalText(g.goal_value, m.unit_type)}${g.tolerance_value ? ` ±${g.tolerance_value}` : ''}, running since ${formatDateUS(g.effective_start_month)}`
                          : `No goal running for ${t.group_name}`,
                        nextNote,
                        'Click to see this goal over time.',
                      ].filter(Boolean).join(' ')

                      const body = (
                        <>
                          {clash && <span style={{ marginRight: 4 }}>⚠</span>}
                          {g
                            ? goalText(g.goal_value, m.unit_type)
                            : next
                              ? <span style={{ color: '#2563eb' }}>→ {goalText(next.goal_value, m.unit_type)}</span>
                              : '—'}
                          {g && next && (
                            <span style={{ color: '#2563eb', fontWeight: 700, marginLeft: 4 }}>•</span>
                          )}
                        </>
                      )
                      const tone = {
                        fontWeight: g ? 500 : 400,
                        color: clash ? '#9a6400' : g ? '#1a1a2e' : next ? '#2563eb' : '#c3c9d2',
                      }

                      return (
                        <td key={t.id} style={{ textAlign: 'center', padding: 0 }}>
                          {/* APT-149 kept: a User may look at the timeline but
                              every button inside it is still hidden from them */}
                          <button
                            onClick={() => openCell(m, t)}
                            title={title}
                            style={{
                              width: '100%', padding: '9px 6px', border: 'none', background: 'transparent',
                              cursor: 'pointer', font: 'inherit', ...tone,
                            }}
                          >
                            {body}
                          </button>
                        </td>
                      )
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )
      )}

      {/* ── APT-157: one team and metric, every goal it has ever had ────── */}
      {schedule && (() => {
        const { metric, team } = schedule
        const rows = cellGoals[`${metric.id}:${team.id}`] ?? []
        const runningNow = rows.filter((g) => goalPhase(g, today) === 'running')
        const clash = runningNow.length > 1
        return (
          <Modal
            title={`${metric.metric_name} — ${team.group_name}`}
            onClose={() => setSchedule(null)}
            footer={
              <>
                {isAdmin && (
                  <button
                    className="btn btn-secondary"
                    style={{ marginRight: 'auto' }}
                    onClick={() => { setSchedule(null); openExtraGoal(metric, team) }}
                  >
                    + Add another goal
                  </button>
                )}
                <button className="btn btn-secondary" onClick={() => setSchedule(null)}>Close</button>
              </>
            }
          >
            {clash && (
              <div style={{ background: '#fff4e5', border: '1px solid #f3cf9a', borderRadius: 6, padding: '10px 12px', fontSize: 12.5, marginBottom: 14 }}>
                <strong>{runningNow.length} goals are running at the same time.</strong>
                <div style={{ marginTop: 4 }}>
                  While they overlap there is no telling which one a report will use, so the
                  figures here cannot be trusted. {isAdmin
                    ? <>Open whichever should not be running and either set an <strong>End Date</strong> or untick <strong>Active</strong>.</>
                    : 'An administrator needs to sort them out.'}
                </div>
              </div>
            )}

            <table style={{ width: '100%', fontSize: 13 }}>
              <thead>
                <tr style={{ fontSize: 11, textTransform: 'uppercase', letterSpacing: '.04em', color: '#6b7a8d' }}>
                  <th style={{ textAlign: 'left', padding: '0 0 6px' }}>Goal</th>
                  <th style={{ textAlign: 'left', padding: '0 0 6px' }}>Period</th>
                  <th style={{ textAlign: 'left', padding: '0 0 6px' }}>Status</th>
                  {isAdmin && <th style={{ padding: '0 0 6px' }} />}
                </tr>
              </thead>
              <tbody>
                {rows.map((g) => {
                  const phase = goalPhase(g, today)
                  const pill = {
                    running:   { text: 'Running now', bg: '#e8f5ec', fg: '#1e7a43' },
                    scheduled: { text: 'Starts later', bg: '#eef4ff', fg: '#2563eb' },
                    ended:     { text: 'Ended',        bg: '#f2f4f7', fg: '#6b7a8d' },
                    off:       { text: 'Turned off',   bg: '#f2f4f7', fg: '#9ca3af' },
                  }[phase]
                  const faded = phase === 'ended' || phase === 'off'
                  return (
                    <tr key={g.id} style={{ borderTop: '1px solid #f0f2f5' }}>
                      <td style={{ padding: '9px 10px 9px 0', fontWeight: 600, whiteSpace: 'nowrap', color: faded ? '#9ca3af' : '#1a1a2e' }}>
                        {goalText(g.goal_value, metric.unit_type)}
                        {g.tolerance_value ? <span style={{ fontWeight: 400, color: '#6b7a8d' }}> ±{g.tolerance_value}</span> : null}
                      </td>
                      <td style={{ padding: '9px 10px 9px 0', color: faded ? '#9ca3af' : '#6b7a8d', whiteSpace: 'nowrap' }}>
                        {g.effective_start_month ? formatDateUS(g.effective_start_month) : 'always'}
                        {' → '}
                        {g.effective_end_month ? formatDateUS(g.effective_end_month) : 'no end date'}
                      </td>
                      <td style={{ padding: '9px 10px 9px 0', whiteSpace: 'nowrap' }}>
                        <span style={{ background: pill.bg, color: pill.fg, borderRadius: 20, padding: '2px 9px', fontSize: 11.5, fontWeight: 600 }}>
                          {pill.text}
                        </span>
                        {clash && phase === 'running' && (
                          <span style={{ color: '#9a6400', fontSize: 11.5, marginLeft: 6 }}>overlapping</span>
                        )}
                      </td>
                      {isAdmin && (
                        <td style={{ padding: '9px 0', textAlign: 'right' }}>
                          <button
                            className="btn btn-sm btn-secondary"
                            onClick={() => { setSchedule(null); openGoal(g, { metric, team }) }}
                          >
                            Edit
                          </button>
                        </td>
                      )}
                    </tr>
                  )
                })}
              </tbody>
            </table>

            <p style={{ fontSize: 12, color: '#6b7a8d', marginTop: 14, marginBottom: 0 }}>
              Each month is scored against whichever goal was running during that month, so ending
              or adding a goal never changes a past report.
              {isAdmin && ' Use + Add another goal to set a goal for a future period — give it a start date, and an end date if it should only run for a while.'}
            </p>
          </Modal>
        )
      })()}

      {/* ── One goal, as many teams as it fits ─────────────────────────── */}
      {adding && isAdmin && (
        <Modal
          title="Add Goal"
          onClose={() => setAdding(null)}
          footer={
            <>
              <button className="btn btn-secondary" onClick={() => setAdding(null)}>Cancel</button>
              <button className="btn btn-primary" onClick={saveAdd} disabled={saving || !adding.metric_id || !adding.teamIds.length}>
                {saving ? 'Saving…' : 'Save'}
              </button>
            </>
          }
        >
          <div className="form-group" style={{ marginBottom: 12 }}>
            <label className="form-label">Metric</label>
            <select className="form-select" value={adding.metric_id} onChange={(e) => setAdding({ ...adding, metric_id: e.target.value })}>
              <option value="">— Select Metric —</option>
              {activeMetrics.map((m) => <option key={m.id} value={m.id}>{m.metric_name}</option>)}
            </select>
          </div>

          <div className="form-row">
            <div className="form-group">
              <label className="form-label">Goal</label>
              <div style={{ position: 'relative' }}>
                <input
                  className="form-input"
                  type="number"
                  step="any"
                  value={adding.goal_value}
                  onChange={(e) => setAdding({ ...adding, goal_value: e.target.value })}
                  style={{ width: '100%', paddingRight: addingMetric?.unit_type === 'percent' ? 26 : undefined }}
                />
                {addingMetric?.unit_type === 'percent' && (
                  <span style={{ position: 'absolute', right: 10, top: '50%', transform: 'translateY(-50%)', fontSize: 13, color: '#9ca3af', pointerEvents: 'none' }}>%</span>
                )}
              </div>
            </div>
            <div className="form-group">
              <label className="form-label">Tolerance</label>
              <input
                className="form-input"
                type="number"
                step="any"
                value={adding.tolerance_value}
                onChange={(e) => setAdding({ ...adding, tolerance_value: e.target.value })}
                placeholder="± 0"
              />
            </div>
            <div className="form-group">
              <label className="form-label">Starts <span style={{ fontWeight: 400, color: '#9ca3af' }}>(MM/DD/YYYY)</span></label>
              <DateInput value={adding.start} onChange={(v) => setAdding({ ...adding, start: v ?? today })} />
            </div>
          </div>
          <p style={{ fontSize: 12, color: '#6b7a8d', marginTop: -4, marginBottom: 14 }}>
            Any current goal ends the day before. Past reports aren&apos;t changed.
          </p>

          <div className="form-group" style={{ marginBottom: 2 }}>
            <label className="form-label" style={{ display: 'flex', alignItems: 'center' }}>
              Teams
              <button
                className="btn btn-sm btn-secondary"
                style={{ marginLeft: 'auto', fontWeight: 400 }}
                onClick={() => setAdding({
                  ...adding,
                  teamIds: addAllTicked ? [] : addableTeamCols.map((t) => t.id),
                })}
              >
                {addAllTicked ? 'Uncheck all' : 'Check all'}
              </button>
            </label>
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))', gap: '0 18px' }}>
            {teamCols.map((t) => {
              const live = adding.metric_id ? (grid[`${adding.metric_id}:${t.id}`] ?? [])[0] : null
              // APT-155: this metric does not apply to this team, so no goal
              const notApplicable = !!adding.metric_id
                && !isMetricApplicable(adding.metric_id, [t.id], exclusionIndex)
              return (
                <label
                  key={t.id}
                  style={{
                    display: 'flex', alignItems: 'center', gap: 8, fontSize: 13,
                    cursor: notApplicable ? 'default' : 'pointer',
                    padding: '7px 0', borderBottom: '1px solid #f0f2f5',
                    color: notApplicable ? '#9ca3af' : undefined,
                  }}
                >
                  <input
                    type="checkbox"
                    disabled={notApplicable}
                    checked={!notApplicable && adding.teamIds.some((id) => String(id) === String(t.id))}
                    onChange={(e) => setAdding({
                      ...adding,
                      teamIds: e.target.checked
                        ? [...adding.teamIds, t.id]
                        : adding.teamIds.filter((id) => String(id) !== String(t.id)),
                    })}
                  />
                  <span style={{ flex: 1 }}>{t.group_name}</span>
                  <span style={{ fontSize: 11.5, color: '#9ca3af' }}>
                    {notApplicable ? 'not applicable'
                      : !adding.metric_id ? ''
                      : live ? `now ${goalText(live.goal_value, addingMetric?.unit_type)}` : 'no goal'}
                  </span>
                </label>
              )
            })}
          </div>
          <p style={{ fontSize: 12, color: '#6b7a8d', marginTop: 10, marginBottom: 0 }}>
            {addAllTicked
              ? 'All teams are checked. Uncheck any team this goal doesn’t apply to.'
              : `${addCheckedCount} of ${addableTeamCols.length} teams selected.`}
          </p>
        </Modal>
      )}

      {editing && isAdmin && (
        <Modal
          title={editing.id ? 'Edit Goal' : 'Add Goal'}
          onClose={() => setEditing(null)}
          footer={
            <>
              {editing.id && (
                <button className="btn btn-danger" onClick={() => deleteGoal(editing.id)} style={{ marginRight: 'auto' }}>
                  Delete Goal
                </button>
              )}
              <button className="btn btn-secondary" onClick={() => setEditing(null)}>Cancel</button>
              <button className="btn btn-primary" onClick={save} disabled={saving}>{saving ? 'Saving…' : 'Save'}</button>
            </>
          }
        >
          {/* APT-157: opened from a cell's timeline, so the team and metric are
              settled — showing them as plain text keeps a new goal from being
              saved against the wrong pair by a stray click */}
          {editing.__from ? (
            <div style={{ background: '#f7f8fa', borderRadius: 6, padding: '10px 12px', fontSize: 13, marginBottom: 14 }}>
              <strong>{editing.__from.metric.metric_name}</strong> — {editing.__from.team.group_name}
              {!editing.id && (
                <div style={{ fontSize: 12, color: '#6b7a8d', marginTop: 3 }}>
                  Give it a start date. Add an end date if it should only run for a set period.
                </div>
              )}
            </div>
          ) : (
            <div className="form-row">
              <div className="form-group">
                <label className="form-label">Team</label>
                <select className="form-select" value={editing.group_id ?? ''} onChange={(e) => setEditing({ ...editing, group_id: e.target.value })}>
                  <option value="">— Select Team —</option>
                  {teams.map((t) => <option key={t.id} value={t.id}>{t.group_name}</option>)}
                </select>
              </div>
              <div className="form-group">
                <label className="form-label">Metric</label>
                <select className="form-select" value={editing.metric_id ?? ''} onChange={(e) => setEditing({ ...editing, metric_id: e.target.value })}>
                  <option value="">— Select Metric —</option>
                  {activeMetrics.map((m) => <option key={m.id} value={m.id}>{m.metric_name}</option>)}
                </select>
              </div>
            </div>
          )}
          <div className="form-row">
            <div className="form-group">
              <label className="form-label">Goal Value</label>
              <input className="form-input" type="number" step="any" value={editing.goal_value ?? ''} onChange={(e) => setEditing({ ...editing, goal_value: e.target.value })} />
            </div>
            <div className="form-group">
              <label className="form-label">Tolerance (±)</label>
              <input className="form-input" type="number" step="any" value={editing.tolerance_value ?? ''} onChange={(e) => setEditing({ ...editing, tolerance_value: e.target.value })} placeholder="Optional" />
            </div>
          </div>
          <div className="form-row">
            <div className="form-group">
              <label className="form-label">Start Date <span style={{ fontWeight: 400, color: '#9ca3af' }}>(MM/DD/YYYY)</span></label>
              <DateInput
                value={editing.effective_start_month}
                onChange={(v) => setEditing({ ...editing, effective_start_month: v })}
              />
            </div>
            <div className="form-group">
              <label className="form-label">End Date <span style={{ fontSize: 11, color: '#9ca3af', fontWeight: 400 }}>(MM/DD/YYYY — leave blank to run until replaced)</span></label>
              <DateInput
                value={editing.effective_end_month}
                onChange={(v) => setEditing({ ...editing, effective_end_month: v })}
              />
            </div>
          </div>
          <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13, cursor: 'pointer', marginTop: 8 }}>
            <input type="checkbox" checked={!!editing.active} onChange={(e) => setEditing({ ...editing, active: e.target.checked })} />
            Active
          </label>
        </Modal>
      )}
    </div>
  )
}
