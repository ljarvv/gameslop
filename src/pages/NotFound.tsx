import { Link } from 'react-router-dom'
import { Slopling, hasPose } from '../components/Slopling'

export function NotFound() {
  return (
    <div className="empty-state">
      <div className="empty-state__tray">
        {hasPose('404') ? (
          <Slopling pose="404" size={96} label="A melted Slopling" />
        ) : (
          '🫗'
        )}
      </div>
      <h1>404 — tray not found</h1>
      <p>Whatever was here either never existed or got scraped into the bin.</p>
      <p style={{ marginTop: 16 }}>
        <Link to="/">Back to the cafeteria</Link>
      </p>
    </div>
  )
}
