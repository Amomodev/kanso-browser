import React from 'react';
import { FileDown, FolderOpen, Pause, Play, Trash2, X } from 'lucide-react';
import type { DownloadItem } from '../../shared/types';

interface DownloadsPageProps {
  downloads: DownloadItem[];
}

function formatBytes(bytes: number): string {
  if (!bytes || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB'];
  let val = bytes;
  let i = 0;
  while (val >= 1024 && i < units.length - 1) {
    val /= 1024;
    i++;
  }
  return `${val.toFixed(i === 0 ? 0 : 1)} ${units[i]}`;
}

export const DownloadsPage: React.FC<DownloadsPageProps> = ({ downloads }) => {
  return (
    <div className="internal-page">
      <div className="page-container">
        <div className="page-header">
          <div>
            <h1 className="page-title">Downloads</h1>
            <p className="page-subtitle">{downloads.length} recorded file(s)</p>
          </div>
          <button className="btn" onClick={() => void window.kanso.clearDownloads()}>
            <Trash2 size={14} />
            Clear Finished
          </button>
        </div>

        <div className="list-table">
          {downloads.length === 0 ? (
            <div className="card" style={{ textAlign: 'center', padding: 36, color: 'var(--text-muted)' }}>
              No downloads yet.
            </div>
          ) : (
            downloads.map((d) => {
              const pct =
                d.totalBytes > 0 ? Math.min(100, Math.round((d.receivedBytes / d.totalBytes) * 100)) : 0;
              return (
                <div key={d.id} className="list-row" style={{ flexDirection: 'column', alignItems: 'stretch', gap: 8 }}>
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0, flex: 1 }}>
                      <FileDown size={18} style={{ color: 'var(--text-secondary)', flexShrink: 0 }} />
                      <div style={{ minWidth: 0 }}>
                        <div style={{ fontWeight: 600 }}>{d.filename}</div>
                        <div
                          style={{
                            fontSize: 11.5,
                            color: 'var(--text-muted)',
                            whiteSpace: 'nowrap',
                            overflow: 'hidden',
                            textOverflow: 'ellipsis',
                          }}
                        >
                          {d.url}
                        </div>
                      </div>
                    </div>

                    <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                      <span className={`badge ${d.state === 'completed' ? 'badge-success' : ''}`}>
                        {d.state}
                      </span>
                      <span style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
                        {formatBytes(d.receivedBytes)}
                        {d.totalBytes > 0 ? ` / ${formatBytes(d.totalBytes)}` : ''}
                      </span>

                      {d.state === 'progressing' && (
                        <>
                          <button
                            className="icon-btn"
                            title="Pause"
                            onClick={() => void window.kanso.pauseDownload(d.id)}
                          >
                            <Pause size={14} />
                          </button>
                          <button
                            className="icon-btn"
                            title="Cancel"
                            onClick={() => void window.kanso.cancelDownload(d.id)}
                          >
                            <X size={14} />
                          </button>
                        </>
                      )}

                      {d.state === 'paused' && (
                        <>
                          <button
                            className="icon-btn"
                            title="Resume"
                            onClick={() => void window.kanso.resumeDownload(d.id)}
                          >
                            <Play size={14} />
                          </button>
                          <button
                            className="icon-btn"
                            title="Cancel"
                            onClick={() => void window.kanso.cancelDownload(d.id)}
                          >
                            <X size={14} />
                          </button>
                        </>
                      )}

                      {d.state === 'completed' && (
                        <>
                          {/\.(pdf|png|jpe?g|gif|webp|svg|bmp|ico|mp4|webm|mp3|wav|ogg|txt|md|json|xml|csv|html?)$/i.test(
                            d.filename,
                          ) && (
                            <button
                              className="btn btn-sm btn-primary"
                              title="Open directly inside a Kanso Browser tab"
                              onClick={() => void window.kanso.openFileInTab(d.savePath)}
                            >
                              Open in Tab
                            </button>
                          )}
                          <button
                            className="btn btn-sm"
                            onClick={() => void window.kanso.openDownloadFile(d.savePath)}
                          >
                            Open
                          </button>
                          <button
                            className="icon-btn"
                            title="Show in folder"
                            onClick={() => void window.kanso.showDownloadInFolder(d.savePath)}
                          >
                            <FolderOpen size={14} />
                          </button>
                        </>
                      )}
                    </div>
                  </div>

                  {(d.state === 'progressing' || d.state === 'paused') && (
                    <div
                      style={{
                        height: 4,
                        borderRadius: 4,
                        background: 'var(--bg-input)',
                        overflow: 'hidden',
                      }}
                    >
                      <div
                        style={{
                          width: `${pct}%`,
                          height: '100%',
                          background: 'var(--accent)',
                          transition: 'width 0.15s ease',
                        }}
                      />
                    </div>
                  )}
                </div>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
};
