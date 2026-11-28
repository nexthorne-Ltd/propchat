'use client';

import React, { useMemo, useRef, useState } from 'react';
import { ImagePlus, Plus, Trash2, X } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import { ImageCropModal } from '@/components/ui/ImageCropModal';
import { useToast } from '@/components/ui/Toast';
import type { Workspace } from '@/types/database';
import { SaveBar, SettingsCard, useReportDirty } from './parts';
import { updateBotPersonasAction } from '@/app/actions/admin';
import { errorMessage } from '@/lib/errors/user-error';
import { BOT_PERSONA_LIMITS, normalizeBotPersonas, personaInitial, type BotPersona } from '@/lib/widget/bot-personas';

const newId = () => `bot${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`;

/**
 * Settings → Chat widget → Bot names & avatars: the names and photos the bot
 * uses in the widget (beside its messages, in the conversation list and the
 * chat header). With several, each visitor gets one of them and keeps it. A
 * chosen photo is cropped to a square first (ImageCropModal), then goes through
 * /api/upload (Cloudinary), like the workspace logo.
 */
export function BotPersonasSettings({ workspace, onWorkspaceUpdated }: { workspace: Workspace; onWorkspaceUpdated?: (w: Workspace) => void }) {
  const toast = useToast();
  const saved = useMemo(
    () => normalizeBotPersonas((workspace.navbar_trigger_config as { bot_personas?: unknown } | null)?.bot_personas),
    [workspace]
  );
  const [list, setList] = useState<BotPersona[]>(saved);
  const [saving, setSaving] = useState(false);
  const [justSaved, setJustSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [uploadingId, setUploadingId] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const uploadFor = useRef<string | null>(null);
  // The picture just chosen, waiting in the crop dialog before it uploads.
  const [cropping, setCropping] = useState<{ id: string; file: File } | null>(null);

  const dirty = JSON.stringify(list) !== JSON.stringify(saved);
  useReportDirty(dirty);

  const edit = (next: BotPersona[]) => {
    setList(next);
    setJustSaved(false);
    setError(null);
  };
  const patch = (id: string, p: Partial<BotPersona>) => edit(list.map((b) => (b.id === id ? { ...b, ...p } : b)));

  async function save() {
    if (list.some((b) => !b.name.trim())) {
      setError('Every bot needs a name.');
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const res = await updateBotPersonasAction(workspace.id, list);
      onWorkspaceUpdated?.(res.workspace);
      setList(res.personas);
      setJustSaved(true);
      toast.success('Bots saved. The widget uses them on the next page load.');
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setSaving(false);
    }
  }

  function choose(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    const id = uploadFor.current;
    if (fileRef.current) fileRef.current.value = '';
    if (!file || !id) return;
    setCropping({ id, file });
  }

  async function upload(id: string, file: File) {
    setUploadingId(id);
    try {
      const body = new FormData();
      body.append('file', file);
      const res = await fetch('/api/upload', { method: 'POST', body });
      const data = await res.json();
      if (!data.url) throw new Error(data.error || 'Upload failed.');
      patch(id, { avatar_url: String(data.url) });
    } catch (err) {
      toast.error(errorMessage(err) || 'Could not upload the picture. Try a smaller image.');
    } finally {
      setUploadingId(null);
    }
  }

  return (
    <div className="space-y-6">
      <input ref={fileRef} type="file" accept="image/*" className="hidden" onChange={choose} />
      {cropping && (
        <ImageCropModal
          file={cropping.file}
          title="Crop the bot's photo"
          onCancel={() => setCropping(null)}
          onConfirm={(cropped) => {
            const { id } = cropping;
            setCropping(null);
            void upload(id, cropped);
          }}
        />
      )}
      <SettingsCard
        title="Bot names & avatars"
        description="Who the visitor sees answering. Each visitor gets one of these bots and keeps it on every chat. With none, the widget uses your logo and title."
      >
        {list.length === 0 ? (
          <p className="text-ui text-ink-2">No bots yet. Add one to give your assistant a name and a face.</p>
        ) : (
          <ul className="space-y-3">
            {list.map((b) => (
              <li key={b.id} className="flex items-center gap-3 rounded-xl border border-line p-3">
                <Avatar persona={b} />
                <div className="flex-1 min-w-0 space-y-1.5">
                  <Input
                    aria-label="Bot name"
                    value={b.name}
                    maxLength={BOT_PERSONA_LIMITS.name}
                    placeholder="Name, for example Rowan"
                    onChange={(e) => patch(b.id, { name: e.target.value })}
                  />
                  <div className="flex flex-wrap gap-1.5">
                    <Button
                      size="xs"
                      variant="secondary"
                      loading={uploadingId === b.id}
                      onClick={() => {
                        uploadFor.current = b.id;
                        fileRef.current?.click();
                      }}
                    >
                      <ImagePlus className="w-3.5 h-3.5" aria-hidden="true" />
                      {b.avatar_url ? 'Change photo' : 'Upload photo'}
                    </Button>
                    {b.avatar_url && (
                      <Button size="xs" variant="ghost" onClick={() => patch(b.id, { avatar_url: null })}>
                        <X className="w-3.5 h-3.5" aria-hidden="true" />
                        Remove photo
                      </Button>
                    )}
                  </div>
                </div>
                <Button variant="ghost" size="sm" iconOnly aria-label={`Delete ${b.name || 'bot'}`} onClick={() => edit(list.filter((x) => x.id !== b.id))}>
                  <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                </Button>
              </li>
            ))}
          </ul>
        )}
        <div className="mt-4">
          <Button
            variant="secondary"
            size="sm"
            disabled={list.length >= BOT_PERSONA_LIMITS.count}
            onClick={() => edit([...list, { id: newId(), name: '', avatar_url: null }])}
          >
            <Plus className="w-3.5 h-3.5" aria-hidden="true" />
            Add a bot
          </Button>
        </div>
      </SettingsCard>

      <SaveBar
        dirty={dirty}
        saving={saving}
        saved={justSaved && !dirty}
        error={error}
        onSave={() => void save()}
        onDiscard={() => {
          setList(saved);
          setError(null);
        }}
      />
    </div>
  );
}

function Avatar({ persona }: { persona: BotPersona }) {
  return (
    <span className="w-12 h-12 shrink-0 rounded-full overflow-hidden bg-accent text-accent-ink grid place-items-center text-md font-semibold">
      {persona.avatar_url ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={persona.avatar_url} alt="" className="w-full h-full object-cover" />
      ) : (
        personaInitial({ name: persona.name || 'B' })
      )}
    </span>
  );
}
