import React, { useEffect, useMemo, useRef, useState } from 'react'
import axios from 'axios'
import './App.css'

const API_BASE = 'http://localhost:8090/api'
const PYTHON_BASE = 'http://localhost:8000'
const CHART_TYPES = ['auto', 'all', 'bar', 'line', 'pie', 'scatter', 'hist', 'box', 'area', 'violin', 'heatmap']

const toAbsoluteUrl = (url) => {
  if (!url) return ''
  if (url.startsWith('http://') || url.startsWith('https://')) return url
  if (url.startsWith('/')) return `${PYTHON_BASE}${url}`
  return `${PYTHON_BASE}/${url}`
}

const historyCacheKeyFor = (email, fileId) => `analytics_history_cache_${email || 'guest'}_${fileId || 'none'}`

const formatTime = (iso) => {
  if (!iso) return ''
  const dt = new Date(iso)
  if (Number.isNaN(dt.getTime())) return ''
  return dt.toLocaleString()
}

const parseApiError = (err, fallbackMessage) => {
  const detail = err?.response?.data?.detail
  const message = err?.response?.data?.message
  const nestedError = err?.response?.data?.error
  if (typeof detail === 'string' && detail.trim()) return detail
  if (typeof message === 'string' && message.trim()) return message
  if (typeof nestedError === 'string' && nestedError.trim()) return nestedError
  if (typeof err?.message === 'string' && err.message.trim()) return err.message
  return fallbackMessage
}

function App() {
  const [screen, setScreen] = useState('login')
  const [email, setEmail] = useState('demo@example.com')
  const [password, setPassword] = useState('password')
  const [token, setToken] = useState('')
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')

  const [selectedFiles, setSelectedFiles] = useState([])
  const [files, setFiles] = useState([])
  const [previewByFileId, setPreviewByFileId] = useState({})
  const [activeFileId, setActiveFileId] = useState(null)

  const [relationships, setRelationships] = useState([])
  const [selectedRelationshipIds, setSelectedRelationshipIds] = useState([])

  const [question, setQuestion] = useState('How many products are there?')
  const [chartType, setChartType] = useState('auto')
  const [chatMessages, setChatMessages] = useState([])
  const [latestResult, setLatestResult] = useState({ summary: '', columns: [], rows: [], charts: [] })
  const [isQuerying, setIsQuerying] = useState(false)

  const [history, setHistory] = useState([])
  const [dashboards, setDashboards] = useState([])
  const [dashboardName, setDashboardName] = useState('My Dashboard')
  const [historyCache, setHistoryCache] = useState({})
  const [expandedReplies, setExpandedReplies] = useState({})
  const [historySearch, setHistorySearch] = useState('')
  const [historyMode, setHistoryMode] = useState('all')
  const inFlightQueryKeyRef = useRef('')
  const chatScrollRef = useRef(null)

  const authHeaders = token ? { Authorization: `Bearer ${token}` } : {}

  const activeFile = useMemo(() => files.find((f) => f.id === activeFileId) || null, [files, activeFileId])
  const visibleCharts = useMemo(
    () => (latestResult.charts || []).filter((chart) => chart.type !== 'none' && chart.downloadUrl).slice(0, 2),
    [latestResult.charts],
  )
  const filteredHistory = useMemo(() => {
    const q = historySearch.trim().toLowerCase()
    const now = Date.now()
    return history.filter((item) => {
      const questionText = String(item?.question || '').toLowerCase()
      const summaryText = String(item?.summary || '').toLowerCase()
      const statusText = String(item?.status || '').toLowerCase()
      const combined = `${questionText} ${summaryText} ${statusText}`
      const matchesText = !q || combined.includes(q)
      if (!matchesText) return false

      if (historyMode === 'withCharts') return Boolean(item?.chartDownloadUrl)
      if (historyMode === 'failed') return statusText.includes('fail')
      if (historyMode === 'recent') {
        const created = new Date(item?.createdAt || '').getTime()
        return Number.isFinite(created) && now - created <= 1000 * 60 * 60 * 24
      }
      return true
    })
  }, [history, historySearch, historyMode])

  const loadWorkspaceData = async (userEmail) => {
    const [filesRes, relRes, historyRes, dashboardsRes] = await Promise.all([
      axios.get(`${API_BASE}/files`, { params: { email: userEmail }, headers: authHeaders }),
      axios.get(`${API_BASE}/query/relationships`, { params: { email: userEmail }, headers: authHeaders }),
      axios.get(`${API_BASE}/query/history`, { params: { email: userEmail }, headers: authHeaders }),
      axios.get(`${API_BASE}/query/dashboards`, { params: { email: userEmail }, headers: authHeaders }),
    ])

    setFiles(filesRes.data || [])
    setRelationships(relRes.data || [])
    setHistory(historyRes.data || [])
    setDashboards(dashboardsRes.data || [])
  }

  const login = async () => {
    setLoading(true)
    setError('')
    try {
      const { data } = await axios.post(`${API_BASE}/auth/login`, { email, password })
      setToken(data.token)
      localStorage.setItem('analytics_token', data.token)
      localStorage.setItem('analytics_email', email)
      setScreen('upload')
      await loadWorkspaceData(email)
    } catch (err) {
      setError(parseApiError(err, 'Login failed.'))
    } finally {
      setLoading(false)
    }
  }

  const register = async () => {
    setLoading(true)
    setError('')
    try {
      await axios.post(`${API_BASE}/auth/register`, { email, password })
      await login()
    } catch (err) {
      setError(parseApiError(err, 'Signup failed.'))
      setLoading(false)
    }
  }

  const logout = () => {
    setToken('')
    localStorage.removeItem('analytics_token')
    localStorage.removeItem('analytics_email')
    setScreen('login')
    setFiles([])
    setActiveFileId(null)
    setSelectedRelationshipIds([])
    setPreviewByFileId({})
    setLatestResult({ summary: '', columns: [], rows: [], charts: [] })
    setChatMessages([])
  }

  const uploadFiles = async () => {
    if (!selectedFiles.length) return
    setLoading(true)
    setError('')
    try {
      const form = new FormData()
      selectedFiles.forEach((file) => form.append('files', file))
      form.append('email', email)
      await axios.post(`${API_BASE}/files/upload-multiple`, form, {
        headers: {
          ...authHeaders,
          'Content-Type': 'multipart/form-data',
        },
      })
      await loadWorkspaceData(email)
      setSelectedFiles([])
    } catch (err) {
      setError(parseApiError(err, 'Upload failed.'))
    } finally {
      setLoading(false)
    }
  }

  const previewFile = async (fileId) => {
    if (previewByFileId[fileId]) return
    try {
      const { data } = await axios.get(`${API_BASE}/files/${fileId}/preview`, {
        params: { email },
        headers: authHeaders,
      })
      setPreviewByFileId((prev) => ({ ...prev, [fileId]: data }))
    } catch (err) {
      setError(parseApiError(err, 'Preview failed for selected file.'))
    }
  }

  const openWorkspace = async (fileId) => {
    setActiveFileId(fileId)
    await previewFile(fileId)
    setScreen('workspace')
  }

  const rememberHistoryAnswer = (questionText, payload) => {
    const q = (questionText || '').trim()
    if (!q) return
    setHistoryCache((prev) => {
      const next = {
        ...prev,
        [q.toLowerCase()]: {
          question: q,
          result: payload,
          at: new Date().toISOString(),
        },
      }
      try {
        localStorage.setItem(historyCacheKeyFor(email, activeFileId), JSON.stringify(next))
      } catch {
        // ignore local storage write issues
      }
      return next
    })
  }

  const handleHistoryClick = (item) => {
    const q = (item?.question || '').trim()
    if (!q) return

    const cached = historyCache[q.toLowerCase()]
    const stamp = new Date().toISOString()

    if (cached?.result) {
      setLatestResult(cached.result)
      setQuestion(q)
      setScreen('workspace')
      setChatMessages((prev) => [
        ...prev,
        { role: 'user', text: q, at: stamp },
        {
          role: 'assistant',
          text: cached.result.summary || item.summary || 'Loaded answer from history.',
          at: stamp,
        },
      ])
      return
    }

    setQuestion(q)
    setScreen('workspace')
    setChatMessages((prev) => [
      ...prev,
      { role: 'user', text: q, at: stamp },
      {
        role: 'assistant',
        text: item?.summary || 'History item loaded. Click Ask to regenerate full result.',
        at: stamp,
      },
    ])
  }

  const findReplyForUserMessage = (userMessageIndex) => {
    for (let i = userMessageIndex + 1; i < chatMessages.length; i += 1) {
      if (chatMessages[i]?.role === 'assistant') return chatMessages[i]
      if (chatMessages[i]?.role === 'user') break
    }
    return null
  }

  const toggleReplyPreview = (idx) => {
    setExpandedReplies((prev) => ({ ...prev, [idx]: !prev[idx] }))
  }

  const askQuery = async () => {
    if (!question.trim() || !activeFileId || isQuerying) return
    const askedQuestion = question.trim()
    const queryKey = JSON.stringify({ askedQuestion, activeFileId, selectedRelationshipIds: [...selectedRelationshipIds].sort(), chartType })
    if (inFlightQueryKeyRef.current === queryKey) return

    setLoading(true)
    setIsQuerying(true)
    setError('')
    inFlightQueryKeyRef.current = queryKey

    setChatMessages((prev) => [...prev, { role: 'user', text: askedQuestion, at: new Date().toISOString() }])

    try {
      const { data } = await axios.post(
        `${API_BASE}/query`,
        {
          email,
          fileIds: [activeFileId],
          relationshipIds: selectedRelationshipIds,
          question: askedQuestion,
          chartType,
        },
        { headers: authHeaders },
      )

      const charts = Array.isArray(data.charts) ? data.charts : data.chart ? [data.chart] : []
      const normalizedCharts = charts
        .map((c) => ({ ...c, downloadUrl: toAbsoluteUrl(c.downloadUrl) }))
        .filter((c) => c.downloadUrl)

      const resultPayload = {
        summary: data.summary || '',
        columns: data.columns || [],
        rows: data.rows || [],
        charts: normalizedCharts,
      }

      setLatestResult(resultPayload)
      rememberHistoryAnswer(askedQuestion, resultPayload)
      setChatMessages((prev) => [
        ...prev,
        {
          role: 'assistant',
          text: data.summary || 'Query completed successfully.',
          at: new Date().toISOString(),
          charts: normalizedCharts,
        },
      ])
      await loadWorkspaceData(email)
    } catch (err) {
      const message = parseApiError(err, 'Query execution failed.')
      setError(message)
      setChatMessages((prev) => [...prev, { role: 'assistant', text: `Query failed: ${message}`, at: new Date().toISOString() }])
    } finally {
      setLoading(false)
      setIsQuerying(false)
      inFlightQueryKeyRef.current = ''
    }
  }

  const saveDashboard = async () => {
    if (!activeFileId) return
    try {
      await axios.post(
        `${API_BASE}/query/dashboards`,
        {
          email,
          name: dashboardName,
          config: {
            activeFileId,
            selectedRelationshipIds,
            question,
            latestResult,
            chartType,
          },
        },
        { headers: authHeaders },
      )
      const { data } = await axios.get(`${API_BASE}/query/dashboards`, { params: { email }, headers: authHeaders })
      setDashboards(data || [])
    } catch (err) {
      setError(parseApiError(err, 'Failed to save dashboard.'))
    }
  }

  const loadDashboard = (dashboard) => {
    try {
      const config = typeof dashboard.configJson === 'string' ? JSON.parse(dashboard.configJson) : dashboard.configJson
      setActiveFileId(config.activeFileId || null)
      setSelectedRelationshipIds(config.selectedRelationshipIds || [])
      setQuestion(config.question || '')
      setLatestResult(config.latestResult || { summary: '', columns: [], rows: [], charts: [] })
      setChartType(config.chartType || 'auto')
      setScreen('workspace')
    } catch (err) {
      setError(parseApiError(err, 'Invalid dashboard payload.'))
    }
  }

  useEffect(() => {
    const savedToken = localStorage.getItem('analytics_token')
    const savedEmail = localStorage.getItem('analytics_email')
    if (savedToken && savedEmail) {
      setToken(savedToken)
      setEmail(savedEmail)
      setScreen('upload')
    }
  }, [])

  useEffect(() => {
    if (token && email) {
      loadWorkspaceData(email).catch(() => {})
    }
  }, [token, email])

  useEffect(() => {
    try {
      const raw = localStorage.getItem(historyCacheKeyFor(email, activeFileId))
      setHistoryCache(raw ? JSON.parse(raw) : {})
    } catch {
      setHistoryCache({})
    }
  }, [email, activeFileId])

  useEffect(() => {
    if (chatScrollRef.current) {
      chatScrollRef.current.scrollTop = chatScrollRef.current.scrollHeight
    }
  }, [chatMessages])

  if (screen === 'login') {
    return (
      <div className="app-root">
        <section className="auth-card fade-in">
          <h1>Analytics Copilot</h1>
          <p>Upload Excel/CSV, ask in plain English, get theory + optional charts.</p>
          <input className="field" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="Email" />
          <input className="field" type="password" value={password} onChange={(e) => setPassword(e.target.value)} placeholder="Password" />
          {error && <div className="error-box">{error}</div>}
          <div className="row-actions">
            <button className="btn primary" onClick={login} disabled={loading}>Login</button>
            <button className="btn" onClick={register} disabled={loading}>Signup</button>
          </div>
        </section>
      </div>
    )
  }

  if (screen === 'upload') {
    return (
      <div className="app-root">
        <header className="topbar fade-in">
          <div>
            <h2>Upload Manager</h2>
            <p>Upload files, preview them, then open one file in the chat workspace.</p>
          </div>
          <div className="row-actions">
            <button className="btn" onClick={() => setScreen('workspace')} disabled={!activeFileId}>Go Workspace</button>
            <button className="btn danger" onClick={logout}>Logout</button>
          </div>
        </header>

        <main className="upload-grid fade-in">
          <section className="panel upload-card upload-card-accent">
            <h3>Upload Files</h3>
            <p className="sub">Drag in multiple sheets and build a query-ready workspace.</p>
            <input type="file" className="field" multiple accept=".csv,.xlsx,.xls" onChange={(e) => setSelectedFiles(Array.from(e.target.files || []))} />
            <button className="btn primary" onClick={uploadFiles} disabled={!selectedFiles.length || loading}>Upload</button>
            {error && <div className="error-box">{error}</div>}
          </section>

          <section className="panel upload-card">
            <h3>Uploaded Files</h3>
            <div className="scroll-list">
              {files.map((file) => (
                <div key={file.id} className={`list-item ${activeFileId === file.id ? 'active' : ''}`}>
                  <div>
                    <div className="name">{file.originalName}</div>
                    <div className="sub">ID {file.id}</div>
                  </div>
                  <div className="row-actions">
                    <button className="btn" onClick={() => previewFile(file.id)}>Preview</button>
                    <button className="btn primary" onClick={() => openWorkspace(file.id)}>Open Chat</button>
                  </div>
                </div>
              ))}
            </div>
          </section>

          <section className="panel upload-card preview-panel">
            <h3>File Preview</h3>

            {!activeFileId || !previewByFileId[activeFileId] ? (
              <p className="muted preview-empty">Select a file and click preview/open chat.</p>
            ) : (
              <div className="preview-content">
                <div className="chip-row chip-row-scroll">
                  {previewByFileId[activeFileId].columns?.slice(0, 12).map((col) => (
                    <span key={col} className="chip">{col}</span>
                  ))}
                </div>

                <div className="table-wrap preview-table-wrap">
                  <table className="preview-table">
                    <thead>
                      <tr>
                        {(previewByFileId[activeFileId].columns || []).map((col) => (
                          <th key={col}>{col}</th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {(previewByFileId[activeFileId].rows || []).map((row, idx) => (
                        <tr key={idx}>
                          {(previewByFileId[activeFileId].columns || []).map((col) => (
                            <td key={`${idx}-${col}`}>{String(row[col])}</td>
                          ))}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
          </section>
        </main>
      </div>
    )
  }

  return (
    <div className="app-root">
      <header className="topbar fade-in">
        <div>
          <h2>Chat Workspace</h2>
          <p>{activeFile ? `Active file: ${activeFile.originalName}` : 'No active file selected'}</p>
        </div>
        <div className="row-actions">
          <button className="btn" onClick={() => setScreen('upload')}>Back to Uploads</button>
          <button className="btn danger" onClick={logout}>Logout</button>
        </div>
      </header>

      <main className="workspace-grid fade-in">
        <section className="panel chat-panel gradient-panel">
          <h3>Chat</h3>
          <div className="chat-layout">
            <aside className="thread-pane">
              <div className="thread-head">Previous Chats</div>
              <input
                className="field thread-search"
                value={historySearch}
                onChange={(e) => setHistorySearch(e.target.value)}
                placeholder="Search history..."
              />
              <div className="chip-row thread-filters">
                <button className={`chip chip-btn ${historyMode === 'all' ? 'active' : ''}`} onClick={() => setHistoryMode('all')}>All</button>
                <button className={`chip chip-btn ${historyMode === 'recent' ? 'active' : ''}`} onClick={() => setHistoryMode('recent')}>Recent</button>
                <button className={`chip chip-btn ${historyMode === 'withCharts' ? 'active' : ''}`} onClick={() => setHistoryMode('withCharts')}>With charts</button>
                <button className={`chip chip-btn ${historyMode === 'failed' ? 'active' : ''}`} onClick={() => setHistoryMode('failed')}>Failed</button>
              </div>
              <div className="thread-list">
                {filteredHistory.length === 0 && <div className="muted">No matching history.</div>}
                {filteredHistory.map((item) => (
                  <div key={item.queryId} className="thread-item">
                    <button className="thread-main" onClick={() => handleHistoryClick(item)}>
                      <div className="name">{item.question}</div>
                      <div className="sub">{item.summary || item.status || 'No summary'}</div>
                      <div className="time">{formatTime(item.createdAt)}</div>
                    </button>
                    <div className="thread-actions">
                      <button className="btn" onClick={() => handleHistoryClick(item)}>Open</button>
                      {item.chartDownloadUrl && (
                        <a className="btn" href={toAbsoluteUrl(item.chartDownloadUrl)} target="_blank" rel="noreferrer">Chart</a>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </aside>

            <div className="conversation-pane">
              <div className="phone-chat-frame">
                <div className="phone-topbar">
                  <span className="phone-dot"></span>
                  <span className="phone-title">Data Chat</span>
                </div>
                <div className="chat-scroll" ref={chatScrollRef}>
                  {chatMessages.map((msg, idx) => (
                    <div key={idx} className={`bubble ${msg.role}`}>
                      <div className="bubble-text">{msg.text}</div>
                      {msg.role === 'user' && (
                        <div className="bubble-tools">
                          <button className="link-btn" onClick={() => toggleReplyPreview(idx)}>
                            {expandedReplies[idx] ? 'Hide Reply' : 'Show Reply'}
                          </button>
                        </div>
                      )}
                      {msg.role === 'user' && expandedReplies[idx] && findReplyForUserMessage(idx) && (
                        <div className="reply-preview">{findReplyForUserMessage(idx)?.text}</div>
                      )}
                      <div className="time">{new Date(msg.at).toLocaleTimeString()}</div>
                    </div>
                  ))}
                </div>
              </div>

              <div className="field-group">
                <textarea className="field" value={question} onChange={(e) => setQuestion(e.target.value)} placeholder="Ask anything about this file..." />
                <select className="field" value={chartType} onChange={(e) => setChartType(e.target.value)}>
                  {CHART_TYPES.map((type) => (
                    <option key={type} value={type}>{type}</option>
                  ))}
                </select>
                <div className="label">Relationships (optional)</div>
                <div className="scroll-list small">
                  {relationships.map((rel) => (
                    <label key={rel.relationshipId} className="checkbox-row">
                      <input
                        type="checkbox"
                        checked={selectedRelationshipIds.includes(rel.relationshipId)}
                        onChange={(e) => {
                          if (e.target.checked) {
                            setSelectedRelationshipIds((prev) => [...prev, rel.relationshipId])
                          } else {
                            setSelectedRelationshipIds((prev) => prev.filter((id) => id !== rel.relationshipId))
                          }
                        }}
                      />
                      <span>{rel.leftName} ({rel.leftKey}) {'->'} {rel.rightName} ({rel.rightKey}) [{rel.joinType}]</span>
                    </label>
                  ))}
                </div>
                <button className="btn primary" onClick={askQuery} disabled={loading || isQuerying || !activeFileId}>
                  {isQuerying ? 'Running...' : 'Ask'}
                </button>
                {error && <div className="error-box">{error}</div>}
              </div>
            </div>
          </div>
        </section>

        <section className="panel result-panel">
          <h3>Answer & Visualization</h3>
          <div className="summary">{latestResult.summary || 'Ask a question to get theory and optional charts.'}</div>
          <div className="meta-box">
            <strong>Result:</strong> {latestResult.rows?.length || 0} row(s), {latestResult.columns?.length || 0} column(s)
            {(latestResult.charts || []).length > 2 ? ', showing 2 charts' : ''}
          </div>

          {visibleCharts.length > 0 && (
            <div className="chart-grid">
              {visibleCharts.map((chart, idx) => (
                  <article key={`${chart.type}-${idx}`} className="chart-card slide-in">
                    <div className="chart-head">
                      <strong>{String(chart.type || 'chart').toUpperCase()}</strong>
                      <div className="row-actions">
                        <a className="btn" href={chart.downloadUrl} target="_blank" rel="noreferrer">Open</a>
                        <a className="btn primary" href={chart.downloadUrl} download>Download</a>
                      </div>
                    </div>
                    <img src={chart.downloadUrl} alt={`${chart.type} chart`} />
                  </article>
                ))}
            </div>
          )}

          <div className="table-wrap large">
            <table>
              <thead>
                <tr>
                  {(latestResult.columns || []).map((col) => (
                    <th key={col}>{col}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {(latestResult.rows || []).map((row, idx) => (
                  <tr key={idx}>
                    {(latestResult.columns || []).map((col) => (
                      <td key={`${idx}-${col}`}>{String(row[col])}</td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="row-actions">
            <input className="field" value={dashboardName} onChange={(e) => setDashboardName(e.target.value)} placeholder="Dashboard name" />
            <button className="btn" onClick={saveDashboard}>Save Dashboard</button>
          </div>
          <div className="scroll-list small">
            {dashboards.map((d) => (
              <button key={d.dashboardId} className="btn" onClick={() => loadDashboard(d)}>
                {d.name}
              </button>
            ))}
          </div>

        </section>
      </main>
    </div>
  )
}

export default App
