import { useEffect, useRef, useState } from 'react';
import { api } from '../api.js';
import { useAuth } from '../auth.jsx';
import { Badge, Bouton, useCharge } from '../components/ui.jsx';

function AudioPlayerConsole({ audioUrl, duration, isMine }) {
  const [isPlaying, setIsPlaying] = useState(false);
  const [progress, setProgress] = useState(0);
  const [currentTime, setCurrentTime] = useState(0);
  const audioRef = useRef(null);

  const cleanUrl = (function() {
    if (!audioUrl) return '';
    if (audioUrl.startsWith('blob:')) return audioUrl;
    if (audioUrl.startsWith('http://') || audioUrl.startsWith('https://')) return audioUrl;
    if (audioUrl.startsWith('/storage/')) return `https://chaptech.mantota.com${audioUrl}`;
    return audioUrl;
  })();

  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) return;

    const handleTimeUpdate = () => {
      if (audio.duration && !isNaN(audio.duration)) {
        setProgress((audio.currentTime / audio.duration) * 100);
        setCurrentTime(audio.currentTime);
      }
    };
    const handleEnded = () => {
      setIsPlaying(false);
      setProgress(0);
      setCurrentTime(0);
    };

    audio.addEventListener('timeupdate', handleTimeUpdate);
    audio.addEventListener('ended', handleEnded);
    return () => {
      audio.removeEventListener('timeupdate', handleTimeUpdate);
      audio.removeEventListener('ended', handleEnded);
    };
  }, []);

  const togglePlay = () => {
    if (!audioRef.current) return;
    if (isPlaying) {
      audioRef.current.pause();
      setIsPlaying(false);
    } else {
      audioRef.current.play().catch((e) => console.warn('Erreur lecture audio:', e));
      setIsPlaying(true);
    }
  };

  const handleSeek = (e) => {
    if (!audioRef.current || !audioRef.current.duration) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const clickX = e.clientX - rect.left;
    const width = rect.width;
    const newTime = (clickX / width) * audioRef.current.duration;
    audioRef.current.currentTime = newTime;
    setProgress((newTime / audioRef.current.duration) * 100);
  };

  const formatSec = (sec) => {
    if (!sec || isNaN(sec)) return '0:00';
    const m = Math.floor(sec / 60);
    const s = Math.floor(sec % 60);
    return `${m}:${s < 10 ? '0' : ''}${s}`;
  };

  return (
    <div className={`flex items-center gap-2.5 p-1 rounded-xl min-w-[210px] max-w-[280px]`}>
      <audio ref={audioRef} src={cleanUrl} preload="metadata" />
      <button
        type="button"
        onClick={togglePlay}
        className={`w-9 h-9 rounded-full flex items-center justify-center shrink-0 transition-transform active:scale-95 shadow-sm ${
          isMine ? 'bg-white text-sky-700 hover:bg-slate-100' : 'bg-sky-600 text-white hover:bg-sky-700'
        }`}
        title={isPlaying ? 'Pause' : 'Écouter'}
      >
        {isPlaying ? (
          <svg className="w-4 h-4 fill-current" viewBox="0 0 24 24">
            <rect x="6" y="4" width="4" height="16" rx="1" />
            <rect x="14" y="4" width="4" height="16" rx="1" />
          </svg>
        ) : (
          <svg className="w-4 h-4 fill-current ml-0.5" viewBox="0 0 24 24">
            <polygon points="5 3 19 12 5 21 5 3" />
          </svg>
        )}
      </button>

      <div className="flex-1 min-w-0 flex flex-col gap-1">
        <div
          onClick={handleSeek}
          className={`relative h-6 rounded-md overflow-hidden cursor-pointer flex items-center ${
            isMine ? 'bg-white/20' : 'bg-slate-100'
          }`}
          title="Cliquer pour avancer"
        >
          <div
            className={`absolute inset-y-0 left-0 transition-all duration-100 pointer-events-none ${
              isMine ? 'bg-white/35' : 'bg-sky-500/25'
            }`}
            style={{ width: `${progress}%` }}
          />
          <div className="relative w-full h-full flex items-center justify-between px-1.5 pointer-events-none">
            {[45, 80, 35, 95, 60, 100, 40, 75, 50, 90, 30, 85, 65, 40, 70, 95, 55, 80, 45, 60].map((h, i) => (
              <span
                key={i}
                className={`w-[2.5px] rounded-full ${isMine ? 'bg-white' : 'bg-sky-600'}`}
                style={{ height: `${h}%` }}
              />
            ))}
          </div>
        </div>
        <div className={`flex justify-between text-[10.5px] font-medium ${isMine ? 'text-sky-100' : 'text-slate-500'}`}>
          <span>Note vocale</span>
          <span>
            {isPlaying
              ? formatSec(currentTime)
              : duration
              ? formatSec(duration)
              : audioRef.current?.duration
              ? formatSec(audioRef.current.duration)
              : '0:00'}
          </span>
        </div>
      </div>
    </div>
  );
}

export default function Messagerie() {
  const { compte } = useAuth();
  const [conversationActiveId, setConversationActiveId] = useState(null);
  const [messages, setMessages] = useState([]);
  const [texte, setTexte] = useState('');
  const [photosFichiers, setPhotosFichiers] = useState([]);
  const [photosApercus, setPhotosApercus] = useState([]);
  const [envoi, setEnvoi] = useState(false);
  const [modalNouveau, setModalNouveau] = useState(false);
  const [destinataireId, setDestinataireId] = useState('');

  // Gestion des tags de dossier (#DOSSIER)
  const [modalTagDossier, setModalTagDossier] = useState(false);
  const [listeDossiers, setListeDossiers] = useState([]);
  const [rechercheDossier, setRechercheDossier] = useState('');
  const [dossierApercu, setDossierApercu] = useState(null);
  const [chargementDossiers, setChargementDossiers] = useState(false);

  const fileInputRef = useRef(null);
  const messagesEndRef = useRef(null);
  const messagesContainerRef = useRef(null);
  const prevConvIdRef = useRef(null);
  const prevLastMsgIdRef = useRef(null);
  const pollCountRef = useRef(0);
  const [hasNewBelow, setHasNewBelow] = useState(false);
  const [transcriptionsIa, setTranscriptionsIa] = useState({});
  const [resumeUrgencesIa, setResumeUrgencesIa] = useState(null);
  const [resumeChargementIa, setResumeChargementIa] = useState(false);

  async function transcrireNoteVocale(msgId) {
    setTranscriptionsIa((prev) => ({ ...prev, [msgId]: { loading: true } }));
    try {
      const res = await api.post(`/ai-admin/messagerie-transcrire/${msgId}`);
      setTranscriptionsIa((prev) => ({ ...prev, [msgId]: { texte: res.transcription } }));
    } catch (err) {
      setTranscriptionsIa((prev) => ({ ...prev, [msgId]: { texte: err?.message || 'Transcription indisponible.' } }));
    }
  }

  async function genererResumeUrgences(tousCanaux = false) {
    setResumeChargementIa(true);
    try {
      const res = await api.post('/ai-admin/messagerie-resumer', {
        conversation_id: tousCanaux ? 0 : (convActive?.id || 0),
      });
      setResumeUrgencesIa(res);
    } catch (err) {
      alert(err?.message || 'Résumé IA indisponible.');
    } finally {
      setResumeChargementIa(false);
    }
  }

  // Charger les conversations
  const conversations = useCharge(() => api.get('/messagerie/conversations'));
  // Charger les comptes de l'entreprise pour ouvrir des chats directs
  const comptes = useCharge(() => api.get('/comptes'));

  const listeConversations = conversations.data ?? [];
  const convActive = listeConversations.find((c) => String(c.id) === String(conversationActiveId)) || (conversationActiveId ? null : listeConversations[0]);

  // Sélectionner la première conversation par défaut
  useEffect(() => {
    if (conversationActiveId === null && listeConversations.length > 0) {
      setConversationActiveId(listeConversations[0].id);
    }
  }, [listeConversations, conversationActiveId]);

  // Synchronisation en temps réel de la liste des canaux (toutes les 4 secondes)
  useEffect(() => {
    const convTimer = setInterval(() => {
      conversations.recharger();
    }, 4000);
    return () => clearInterval(convTimer);
  }, []);

  function scrollToBottom(smooth = false) {
    const el = messagesContainerRef.current;
    if (!el) return;
    el.scrollTo({
      top: el.scrollHeight,
      behavior: smooth ? 'smooth' : 'auto',
    });
    setHasNewBelow(false);
  }

  function estProcheDuBas() {
    const el = messagesContainerRef.current;
    if (!el) return true;
    return el.scrollHeight - el.scrollTop - el.clientHeight < 150;
  }

  // Charger les messages du canal actif + polling léger sans bloquer ni forcer le scroll utilisateur
  useEffect(() => {
    if (!convActive?.id) return;

    let monte = true;
    pollCountRef.current = 0;

    async function chargerMessages(initial = false) {
      try {
        pollCountRef.current += 1;
        const res = await api.get(`/messagerie/conversations/${convActive.id}/messages`);
        if (!monte) return;
        const nextMsgs = res.messages ?? [];

        setMessages((prev) => {
          // Ne jamais recréer le tableau si rien n'a changé (évite les re-rendus et sauts de scroll)
          if (
            !initial &&
            prev.length === nextMsgs.length &&
            (prev[prev.length - 1]?.id ?? 0) === (nextMsgs[nextMsgs.length - 1]?.id ?? 0) &&
            (prev[0]?.id ?? 0) === (nextMsgs[0]?.id ?? 0)
          ) {
            return prev;
          }
          return nextMsgs;
        });
      } catch (err) {
        console.error('Erreur chargement messages', err);
      }
    }

    chargerMessages(true);
    const timer = setInterval(() => chargerMessages(false), 3500);

    return () => {
      monte = false;
      clearInterval(timer);
    };
  }, [convActive?.id]);

  // Défilement intelligent : uniquement au changement de canal, à l'envoi par soi-même, ou si l'utilisateur était déjà en bas
  useEffect(() => {
    const convChanged = String(prevConvIdRef.current) !== String(convActive?.id);
    const lastMsg = messages[messages.length - 1];
    const lastId = lastMsg?.id ?? 0;
    const msgAdded = lastId > 0 && lastId !== prevLastMsgIdRef.current;

    if (convChanged) {
      prevConvIdRef.current = convActive?.id ?? null;
      prevLastMsgIdRef.current = lastId;
      requestAnimationFrame(() => scrollToBottom(false));
      return;
    }

    if (msgAdded) {
      prevLastMsgIdRef.current = lastId;
      if (lastMsg?.est_moi || estProcheDuBas()) {
        requestAnimationFrame(() => scrollToBottom(true));
      } else {
        setHasNewBelow(true);
      }
    }
  }, [messages, convActive?.id]);

  function gererPhotos(e) {
    const files = Array.from(e.target.files || []);
    if (!files.length) return;
    const newPreviews = files.map((f) => ({
      name: f.name,
      url: URL.createObjectURL(f),
      file: f,
    }));
    setPhotosFichiers((prev) => [...prev, ...files]);
    setPhotosApercus((prev) => [...prev, ...newPreviews]);
  }

  function supprimerPhoto(idx) {
    setPhotosFichiers((prev) => prev.filter((_, i) => i !== idx));
    setPhotosApercus((prev) => prev.filter((_, i) => i !== idx));
  }

  function annulerToutesPhotos() {
    setPhotosFichiers([]);
    setPhotosApercus([]);
    if (fileInputRef.current) fileInputRef.current.value = '';
  }

  const estModeGfo = Boolean(compte?.modules_actifs?.reseau_ftth) && compte?.modules_actifs?.raccordement === false;

  async function ouvrirSelecteurDossier() {
    setChargementDossiers(true);
    try {
      if (estModeGfo) {
        const res = await api.get('/ftth/tickets');
        const items = res?.data ?? (Array.isArray(res) ? res : []);
        setListeDossiers(
          (Array.isArray(items) ? items : []).map((t) => ({
            ...t,
            _estTicketGfo: true,
            id: t.reference || String(t.id),
            client_nom: `${t.element_code || t.titre || 'Ticket'} (${t.statut || ''})`,
            adresse: t.titre || t.description || '',
            ville: t.ville_zone || t.sro_code || '',
          }))
        );
      } else {
        const res = await api.get('/interventions?limit=100');
        const items = res?.data ?? (Array.isArray(res) ? res : []);
        setListeDossiers(Array.isArray(items) ? items : []);
      }
    } catch (err) {
      console.warn('Erreur chargement dossiers', err);
      setListeDossiers([]);
    } finally {
      setChargementDossiers(false);
    }
    setRechercheDossier('');
    setModalTagDossier(true);
  }

  function insererTagDossier(d) {
    if (d._estTicketGfo) {
      const tag = `#TKT-${String(d.reference || d.id).toUpperCase()} [${d.element_code || 'GFO'}] `;
      setTexte((prev) => prev + (prev && !prev.endsWith(' ') ? ' ' : '') + tag);
      setModalTagDossier(false);
      return;
    }
    const nom = (typeof d.client_nom === 'object' ? d.client_nom?.nom : d.client_nom) || d.client || 'Dossier';
    const tag = `#DOS-${String(d.id || '').toUpperCase()} [${nom}] `;
    setTexte((prev) => prev + (prev && !prev.endsWith(' ') ? ' ' : '') + tag);
    setModalTagDossier(false);
  }

  async function inspecterTagDossier(tag) {
    const mTkt = tag.match(/#TKT-([A-Za-z0-9_-]+)/i);
    if (mTkt) {
      const refCode = mTkt[1].toUpperCase();
      try {
        const res = await api.get('/ftth/tickets');
        const list = res?.data ?? (Array.isArray(res) ? res : []);
        const tk = (Array.isArray(list) ? list : []).find(
          (t) => String(t.reference || '').toUpperCase() === refCode || String(t.id) === refCode
        );
        if (tk) {
          setDossierApercu({ ...tk, _estTicketGfo: true });
          return;
        }
        alert(`Ticket ${refCode} introuvable.`);
      } catch {
        alert(`Impossible de charger le ticket ${refCode}.`);
      }
      return;
    }

    const match = tag.match(/#DOS-([A-Za-z0-9_-]+)/i);
    if (!match) return;
    const code = match[1];
    try {
      const res = await api.get(`/interventions/${code}`);
      const dossier = res?.data || (res?.id ? res : null);
      if (dossier) {
        setDossierApercu(dossier);
        return;
      }
    } catch {}
    try {
      const res = await api.get(`/interventions?recherche=${code}`);
      const items = res?.data ?? (Array.isArray(res) ? res : []);
      if (items.length > 0) {
        setDossierApercu(items[0]);
      } else {
        alert(`Dossier #${code} introuvable.`);
      }
    } catch {
      alert(`Impossible de charger les détails du dossier #${code}.`);
    }
  }

  function renderContenuAvecTags(txt) {
    if (!txt) return null;
    const regex = /(#(?:DOS|TKT)-[A-Za-z0-9_-]+(?:\s*\[[^\]]+\])?)/gi;
    const parts = txt.split(regex);
    return parts.map((part, index) => {
      if (part && /^#(?:DOS|TKT)-/i.test(part)) {
        return (
          <button
            key={index}
            type="button"
            onClick={() => inspecterTagDossier(part)}
            className="inline-flex items-center gap-1 mx-1 px-2 py-0.5 rounded-md font-bold text-xs bg-sky-100 text-sky-800 border border-sky-300 hover:bg-sky-200 transition-colors cursor-pointer"
            title="Cliquer pour ouvrir la fiche"
          >
            {part}
          </button>
        );
      }
      return part;
    });
  }

  // Enregistrement Audio / Note Vocale
  const [isRecording, setIsRecording] = useState(false);
  const [recordingSeconds, setRecordingSeconds] = useState(0);
  const mediaRecorderRef = useRef(null);
  const mediaStreamRef = useRef(null);
  const recordingTimerRef = useRef(null);
  const audioChunksRef = useRef([]);

  async function startRecording() {
    try {
      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        alert("L'enregistrement audio n'est pas supporté par ce navigateur.");
        return;
      }
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      mediaStreamRef.current = stream;
      audioChunksRef.current = [];

      let mimeType = 'audio/webm';
      if (typeof MediaRecorder !== 'undefined') {
        if (!MediaRecorder.isTypeSupported('audio/webm')) {
          if (MediaRecorder.isTypeSupported('audio/mp4')) mimeType = 'audio/mp4';
          else if (MediaRecorder.isTypeSupported('audio/ogg')) mimeType = 'audio/ogg';
          else mimeType = '';
        }
      }

      const recorder = mimeType ? new MediaRecorder(stream, { mimeType }) : new MediaRecorder(stream);
      mediaRecorderRef.current = recorder;

      recorder.ondataavailable = (event) => {
        if (event.data && event.data.size > 0) {
          audioChunksRef.current.push(event.data);
        }
      };

      recorder.start(100);
      setIsRecording(true);
      setRecordingSeconds(0);

      if (recordingTimerRef.current) clearInterval(recordingTimerRef.current);
      recordingTimerRef.current = setInterval(() => {
        setRecordingSeconds((prev) => prev + 1);
      }, 1000);
    } catch (err) {
      console.error('Erreur accès micro:', err);
      alert("Impossible d'accéder au microphone. Veuillez autoriser l'accès au micro dans votre navigateur.");
    }
  }

  function cancelRecording() {
    if (recordingTimerRef.current) clearInterval(recordingTimerRef.current);
    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
      try { mediaRecorderRef.current.stop(); } catch {}
    }
    if (mediaStreamRef.current) {
      try { mediaStreamRef.current.getTracks().forEach((track) => track.stop()); } catch {}
    }
    setIsRecording(false);
    setRecordingSeconds(0);
    audioChunksRef.current = [];
  }

  async function stopAndSendRecording() {
    if (!mediaRecorderRef.current || !isRecording) return;
    const duration = recordingSeconds || 1;

    if (recordingTimerRef.current) clearInterval(recordingTimerRef.current);
    const recorder = mediaRecorderRef.current;

    recorder.onstop = async () => {
      const tempId = 'temp_audio_' + Date.now();
      try {
        const mimeType = recorder.mimeType || 'audio/webm';
        const audioBlob = new Blob(audioChunksRef.current, { type: mimeType });
        if (audioBlob.size === 0) {
          alert('Enregistrement audio vide.');
          return;
        }

        let ext = 'webm';
        if (mimeType.includes('mp4')) ext = 'mp4';
        else if (mimeType.includes('ogg')) ext = 'ogg';
        else if (mimeType.includes('wav')) ext = 'wav';

        const localUrl = URL.createObjectURL(audioBlob);

        // Optimiste instantané
        const msgOptimiste = {
          id: tempId,
          contenu: null,
          photo_url: null,
          audio_url: localUrl,
          audio_duree: duration,
          auteur: {
            id: compte?.id || 1,
            nom: compte?.nom || 'Moi',
            role: compte?.role || 'admin',
          },
          est_moi: true,
          created_at: new Date().toISOString(),
          _pending: true,
        };
        setMessages((prev) => [...prev, msgOptimiste]);

        const formData = new FormData();
        formData.append('audio', audioBlob, `vocal_${Date.now()}.${ext}`);
        formData.append('audio_duree', String(duration));

        const token = localStorage.getItem('chaptech.token') || '';
        fetch(`/api/v1/messagerie/conversations/${convActive.id}/messages`, {
          method: 'POST',
          headers: token ? { Authorization: `Bearer ${token}` } : {},
          body: formData,
        })
          .then(async (res) => {
            const nouveau = await res.json().catch(() => null);
            if (!res.ok) throw new Error(nouveau?.error || "Échec de l'envoi de la note vocale");
            setMessages((prev) => prev.map((m) => m.id === tempId ? { ...nouveau, est_moi: true, _pending: false } : m));
            conversations.recharger();
          })
          .catch((err) => {
            console.error('Erreur envoi audio:', err);
            setMessages((prev) => prev.map((m) => m.id === tempId ? { ...m, _error: true, _pending: false } : m));
          });
      } catch (err) {
        alert(err.message ?? "Erreur lors de l'envoi de la note vocale");
      } finally {
        if (mediaStreamRef.current) {
          try { mediaStreamRef.current.getTracks().forEach((track) => track.stop()); } catch {}
        }
        setIsRecording(false);
        setRecordingSeconds(0);
        audioChunksRef.current = [];
      }
    };

    try {
      recorder.stop();
    } catch {
      cancelRecording();
    }
  }

  async function envoyer(e) {
    e?.preventDefault();
    if (!texte.trim() && photosFichiers.length === 0) return;
    if (!convActive?.id) return;

    if (photosFichiers.length > 0) {
      const filesToUpload = [...photosFichiers];
      const initialText = texte.trim();
      setTexte('');
      annulerToutesPhotos();

      const token = localStorage.getItem('chaptech.token') || '';
      const headers = { Accept: 'application/json' };
      if (token) headers['Authorization'] = `Bearer ${token}`;

      filesToUpload.forEach((photo, i) => {
        const tempId = `temp_photo_${Date.now()}_${i}`;
        const localUrl = URL.createObjectURL(photo);
        const msgOptimiste = {
          id: tempId,
          contenu: i === 0 && initialText ? initialText : null,
          photo_url: localUrl,
          photo_nom: photo.name,
          auteur: {
            id: compte?.id || 1,
            nom: compte?.nom || 'Moi',
            role: compte?.role || 'admin',
          },
          est_moi: true,
          created_at: new Date().toISOString(),
          _pending: true,
        };
        setMessages((prev) => [...prev, msgOptimiste]);

        const formData = new FormData();
        if (i === 0 && initialText) {
          formData.append('contenu', initialText);
        }
        formData.append('photo', photo);

        fetch(`/api/v1/messagerie/conversations/${convActive.id}/messages`, {
          method: 'POST',
          headers,
          body: formData,
        })
          .then(async (res) => {
            const data = await res.json().catch(() => null);
            if (!res.ok) throw new Error(data?.error || 'Échec upload photo');
            setMessages((prev) => prev.map((m) => m.id === tempId ? { ...data, est_moi: true, _pending: false } : m));
            conversations.recharger();
          })
          .catch((err) => {
            console.error('Erreur upload:', err);
            setMessages((prev) => prev.map((m) => m.id === tempId ? { ...m, _error: true, _pending: false } : m));
          });
      });
      return;
    }

    const texteAEnvoyer = texte.trim();
    setTexte('');
    const tempId = 'temp_' + Date.now();
    const msgOptimiste = {
      id: tempId,
      contenu: texteAEnvoyer,
      auteur: {
        id: compte?.id || 1,
        nom: compte?.nom || 'Moi',
        role: compte?.role || 'admin',
      },
      est_moi: true,
      created_at: new Date().toISOString(),
      _pending: true,
    };
    setMessages((prev) => [...prev, msgOptimiste]);

    api.post(`/messagerie/conversations/${convActive.id}/messages`, {
      contenu: texteAEnvoyer,
    })
      .then((nouveau) => {
        setMessages((prev) => prev.map((m) => m.id === tempId ? { ...nouveau, est_moi: true, _pending: false } : m));
        conversations.recharger();
      })
      .catch((postErr) => {
        setMessages((prev) => prev.filter((m) => m.id !== tempId));
        setTexte(texteAEnvoyer);
        alert(postErr.message ?? 'Erreur envoi message');
      });
  }

  async function supprimer(msgId) {
    if (!confirm('Supprimer ce message pour tout le monde ?')) return;
    try {
      await api.delete(`/messagerie/messages/${msgId}`);
      setMessages((prev) => prev.filter((m) => m.id !== msgId));
    } catch (err) {
      alert(err.corps?.error ?? 'Impossible de supprimer.');
    }
  }

  async function lancerDiscussionDirecte(e) {
    e.preventDefault();
    if (!destinataireId) return;
    try {
      const res = await api.post('/messagerie/conversations/directe', {
        destinataire_id: Number(destinataireId),
      });
      setModalNouveau(false);
      setDestinataireId('');
      await conversations.recharger();
      setConversationActiveId(res.id);
    } catch (err) {
      alert(err.corps?.error ?? 'Erreur lors de la création de la discussion.');
    }
  }

  // Filtrer les contacts éligibles (tous sauf moi)
  const contacts = (comptes.data?.data ?? []).filter((c) => c.id !== compte.id);

  // Groupement des conversations
  const canauxEntreprise = listeConversations.filter((c) => c.type === 'entreprise');
  const canauxVilles = listeConversations.filter((c) => c.type === 'ville');
  const canauxEquipes = listeConversations.filter((c) => c.type === 'equipe');
  const discussionsDirectes = listeConversations.filter((c) => c.type === 'direct');

  return (
    <div className="flex flex-col md:flex-row h-[calc(100dvh-5rem)] lg:h-[calc(100dvh-2.5rem)] min-h-[500px] overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
      {/* 1. Colonne de gauche : Canaux et discussions */}
      <aside className="w-full md:w-72 lg:w-80 max-h-48 md:max-h-none flex-shrink-0 min-h-0 flex flex-col border-b md:border-b-0 md:border-r border-slate-200 bg-slate-50/70">
        <div className="flex items-center justify-between border-b border-slate-200 p-4 bg-white">
          <div>
            <h2 className="font-bold text-slate-900 flex items-center gap-2">
              <span>ChatTech</span>
            </h2>
            <p className="text-xs text-slate-500">Messagerie interne sécurisée</p>
          </div>
          <button
            onClick={() => setModalNouveau(true)}
            title="Nouvelle discussion privée"
            className="rounded-lg bg-sky-50 border border-sky-200 px-2.5 py-1 text-xs font-semibold text-sky-700 hover:bg-sky-100 transition-colors"
          >
            + Privé
          </button>
        </div>

        <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain p-3 space-y-4">
          {/* Canaux généraux */}
          <div className="space-y-1">
            <p className="px-2 text-[10px] font-bold uppercase tracking-wider text-slate-400">
              Canaux Généraux
            </p>
            {canauxEntreprise.map((c) => (
              <BoutonCanal
                key={c.id}
                conv={c}
                actif={String(c.id) === String(convActive?.id)}
                onClick={() => setConversationActiveId(c.id)}
              />
            ))}
          </div>

          {/* Canaux de Ville */}
          {canauxVilles.length > 0 && (
            <div className="space-y-1">
              <p className="px-2 text-[10px] font-bold uppercase tracking-wider text-slate-400">
                Canaux par Ville
              </p>
              {canauxVilles.map((c) => (
                <BoutonCanal
                  key={c.id}
                  conv={c}
                  actif={String(c.id) === String(convActive?.id)}
                  onClick={() => setConversationActiveId(c.id)}
                />
              ))}
            </div>
          )}

          {/* Canaux d'Équipe */}
          {canauxEquipes.length > 0 && (
            <div className="space-y-1">
              <p className="px-2 text-[10px] font-bold uppercase tracking-wider text-slate-400">
                Canaux d'Équipes
              </p>
              {canauxEquipes.map((c) => (
                <BoutonCanal
                  key={c.id}
                  conv={c}
                  actif={String(c.id) === String(convActive?.id)}
                  onClick={() => setConversationActiveId(c.id)}
                />
              ))}
            </div>
          )}

          {/* Discussions privées 1 à 1 */}
          <div className="space-y-1">
            <p className="px-2 text-[10px] font-bold uppercase tracking-wider text-slate-400">
              Messages Privés (1 à 1)
            </p>
            {discussionsDirectes.length === 0 && (
              <p className="px-2 text-xs italic text-slate-400">Aucune discussion privée.</p>
            )}
            {discussionsDirectes.map((c) => (
              <BoutonCanal
                key={c.id}
                conv={c}
                actif={String(c.id) === String(convActive?.id)}
                onClick={() => setConversationActiveId(c.id)}
              />
            ))}
          </div>
        </div>
      </aside>

      {/* 2. Fenêtre de discussion principale */}
      <section className="relative flex flex-1 min-w-0 min-h-0 flex-col overflow-hidden bg-white">
        {convActive ? (
          <>
            {/* En-tête de la discussion active */}
            <header className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 bg-white px-6 py-3 shadow-xs">
              <div>
                <h3 className="font-bold text-slate-900 flex items-center gap-2">
                  <span>{convActive.titre}</span>
                  <Badge valeur={convActive.type} />
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  {convActive.membres_count ?? convActive.membres?.length ?? 0} membres connectés dans ce canal
                </p>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={resumeChargementIa}
                  onClick={() => genererResumeUrgences(false)}
                  className="rounded-lg border border-sky-200 bg-sky-50 px-3 py-1.5 text-xs font-bold text-sky-800 hover:bg-sky-100 disabled:opacity-50"
                >
                  {resumeChargementIa ? 'Analyse IA...' : 'Résumer ce canal (IA)'}
                </button>
                <button
                  type="button"
                  disabled={resumeChargementIa}
                  onClick={() => genererResumeUrgences(true)}
                  className="rounded-lg bg-[#142D4E] px-3 py-1.5 text-xs font-bold text-white hover:bg-sky-800 disabled:opacity-50"
                >
                  Urgences tous canaux
                </button>
              </div>
            </header>

            {resumeUrgencesIa && (
              <div className="border-b border-indigo-200 bg-indigo-50/70 px-6 py-3 text-xs space-y-2">
                <div className="flex items-center justify-between">
                  <span className="font-extrabold text-indigo-950">Synthèse Chap IA des urgences terrain</span>
                  <button
                    type="button"
                    onClick={() => setResumeUrgencesIa(null)}
                    className="font-bold text-slate-500 hover:text-slate-800"
                  >
                    Fermer
                  </button>
                </div>
                <p className="text-slate-800">{resumeUrgencesIa.resume}</p>
                {Array.isArray(resumeUrgencesIa.urgences) && resumeUrgencesIa.urgences.length > 0 && (
                  <ul className="space-y-1">
                    {resumeUrgencesIa.urgences.map((u, ui) => (
                      <li key={ui} className="rounded-lg border border-indigo-100 bg-white px-2.5 py-1.5 text-slate-800">
                        <span className="font-bold text-sky-800">[{u.categorie} | {u.canal}]</span> {u.detail}
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            )}

            {/* Zone des messages */}
            <div
              ref={messagesContainerRef}
              onScroll={() => {
                if (estProcheDuBas() && hasNewBelow) setHasNewBelow(false);
              }}
              className="flex-1 min-h-0 overflow-y-auto overscroll-contain p-4 sm:p-6 space-y-4 bg-slate-50/30"
            >
              {messages.length === 0 && (
                <div className="flex h-full items-center justify-center text-center text-slate-400 text-sm">
                  <p>Aucun message pour l'instant dans ce canal.</p>
                </div>
              )}

              {messages.map((m) => (
                <div
                  key={m.id}
                  className={`flex flex-col ${m.est_moi ? 'items-end' : 'items-start'}`}
                >
                  <div className="flex items-baseline gap-2 mb-1 px-1">
                    <span className="text-xs font-semibold text-slate-700">
                      {m.est_moi ? 'Moi' : m.auteur?.nom}
                    </span>
                    {!m.est_moi && m.auteur?.role && (
                      <span className="text-[10px] text-slate-400 font-mono">
                        ({m.auteur.role})
                      </span>
                    )}
                    <span className="text-[10px] text-slate-400">
                      {m.created_at ? new Date(m.created_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : ''}
                    </span>
                  </div>

                  <div
                    className={`group relative max-w-lg rounded-2xl p-3 text-sm shadow-sm ${
                      m.est_moi
                        ? 'bg-[#142D4E] text-white rounded-tr-none'
                        : 'bg-white text-slate-900 rounded-tl-none border border-slate-200'
                    }`}
                  >
                    {/* Photo jointe */}
                    {m.photo_url && (
                      <div className="mb-2 overflow-hidden rounded-xl bg-slate-100">
                        <img
                          src={m.photo_url.replace(/^https?:\/\/[^\/]+\/storage\//i, '/storage/')}
                          alt={m.photo_nom || 'Photo'}
                          className="max-h-60 w-auto rounded-lg object-contain cursor-pointer transition-transform hover:scale-105"
                          onClick={() => window.open(m.photo_url.replace(/^https?:\/\/[^\/]+\/storage\//i, '/storage/'), '_blank')}
                          onError={(e) => {
                            if (!e.target.dataset.triedFallback) {
                              e.target.dataset.triedFallback = '1';
                              e.target.src = m.photo_url;
                            }
                          }}
                        />
                      </div>
                    )}

                    {/* Note vocale */}
                    {m.audio_url && (
                      <div className="my-1 space-y-1.5">
                        <AudioPlayerConsole
                          audioUrl={m.audio_url}
                          duration={m.audio_duree}
                          isMine={m.est_moi}
                        />
                        <div>
                          <button
                            type="button"
                            onClick={() => transcrireNoteVocale(m.id)}
                            className={`text-[11px] font-bold underline ${
                              m.est_moi ? 'text-sky-200 hover:text-white' : 'text-sky-700 hover:text-sky-900'
                            }`}
                          >
                            {transcriptionsIa[m.id]?.loading ? 'Transcription Whisper...' : 'Transcrire vocal (IA)'}
                          </button>
                        </div>
                        {transcriptionsIa[m.id]?.texte && (
                          <p
                            className={`rounded-lg px-2.5 py-1.5 text-xs ${
                              m.est_moi ? 'bg-white/15 text-white' : 'bg-slate-100 text-slate-800'
                            }`}
                          >
                            {transcriptionsIa[m.id].texte}
                          </p>
                        )}
                      </div>
                    )}

                    {/* Texte du message */}
                    {m.contenu && (
                      <p className="whitespace-pre-wrap leading-relaxed">
                        {renderContenuAvecTags(m.contenu)}
                      </p>
                    )}

                    {/* Action de suppression */}
                    {(m.est_moi || compte.role === 'admin' || compte.role === 'super_admin') && (
                      <button
                        onClick={() => supprimer(m.id)}
                        title="Supprimer ce message"
                        className="absolute -top-2 -right-2 hidden rounded-full bg-white border border-slate-200 p-1 text-slate-400 hover:text-rose-600 shadow-sm group-hover:block"
                      >
                        <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" />
                        </svg>
                      </button>
                    )}
                  </div>
                </div>
              ))}
              <div ref={messagesEndRef} />
            </div>

            {hasNewBelow && (
              <div className="flex justify-center -mt-10 mb-2 z-10 pointer-events-none">
                <button
                  type="button"
                  onClick={() => scrollToBottom(true)}
                  className="pointer-events-auto rounded-full bg-[#142D4E] text-white px-3.5 py-1.5 text-xs font-bold shadow-lg hover:bg-sky-700 transition-colors"
                >
                  ↓ Nouveaux messages en bas
                </button>
              </div>
            )}

            {/* Aperçu des photos sélectionnées avant envoi */}
            {photosApercus.length > 0 && (
              <div className="flex items-center gap-3 border-t border-slate-200 bg-slate-50 p-2.5 px-6 overflow-x-auto">
                <div className="flex items-center gap-2">
                  {photosApercus.map((p, idx) => (
                    <div key={idx} className="relative shrink-0">
                      <img
                        src={p.url}
                        alt={p.name}
                        className="h-16 w-16 rounded-lg object-cover border border-slate-200 shadow-xs"
                      />
                      <button
                        type="button"
                        onClick={() => supprimerPhoto(idx)}
                        className="absolute -top-1.5 -right-1.5 rounded-full bg-rose-600 text-white p-0.5 w-4 h-4 flex items-center justify-center font-bold text-xs shadow-xs hover:bg-rose-700"
                        title="Retirer cette image"
                      >
                        &times;
                      </button>
                    </div>
                  ))}
                </div>
                <div className="flex flex-col gap-1 text-xs text-slate-600">
                  <span className="font-semibold">{photosApercus.length} photo(s) sélectionnée(s)</span>
                  <button
                    type="button"
                    onClick={annulerToutesPhotos}
                    className="text-[11px] text-rose-600 hover:underline text-left font-medium"
                  >
                    Tout retirer
                  </button>
                </div>
              </div>
            )}

            {/* Barre d'enregistrement vocal OU Formulaire standard */}
            {isRecording ? (
              <div className="flex items-center justify-between border-t border-rose-200 bg-rose-50 p-4">
                <div className="flex items-center gap-3">
                  <span className="w-3 h-3 rounded-full bg-rose-600 animate-ping shrink-0" />
                  <span className="text-xs font-semibold text-rose-800">
                    Enregistrement de la note vocale :
                  </span>
                  <span className="font-mono text-sm font-bold text-rose-900">
                    {Math.floor(recordingSeconds / 60)}:{(recordingSeconds % 60) < 10 ? '0' : ''}{recordingSeconds % 60}
                  </span>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={cancelRecording}
                    className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 transition-colors"
                  >
                    Annuler
                  </button>
                  <button
                    type="button"
                    onClick={stopAndSendRecording}
                    disabled={envoi}
                    className="flex items-center gap-1.5 rounded-lg bg-rose-600 px-3.5 py-1.5 text-xs font-bold text-white hover:bg-rose-700 transition-colors shadow-sm disabled:opacity-50"
                  >
                    <svg className="w-3.5 h-3.5 fill-none stroke-current" strokeWidth={2.5} viewBox="0 0 24 24">
                      <path strokeLinecap="round" strokeLinejoin="round" d="M5 12h14M12 5l7 7-7 7" />
                    </svg>
                    <span>{envoi ? 'Envoi…' : 'Envoyer le vocal'}</span>
                  </button>
                </div>
              </div>
            ) : (
              <form onSubmit={envoyer} className="border-t border-slate-200 bg-white p-4">
                <div className="flex items-center gap-2.5">
                  <input
                    type="file"
                    accept="image/*"
                    multiple
                    ref={fileInputRef}
                    onChange={gererPhotos}
                    className="hidden"
                    id="chat-photo-input"
                  />
                  <label
                    htmlFor="chat-photo-input"
                    className="cursor-pointer rounded-xl border border-slate-200 bg-slate-50 p-2.5 text-slate-600 hover:bg-slate-100 hover:text-slate-900 transition-colors shadow-xs"
                    title="Ajouter des photos (sélection multiple supportée)"
                  >
                    <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M3 9a2 2 0 012-2h.93a2 2 0 001.664-.89l.812-1.22A2 2 0 0110.07 4h3.86a2 2 0 011.664.89l.812 1.22A2 2 0 0018.07 7H19a2 2 0 012 2v9a2 2 0 01-2 2H5a2 2 0 01-2-2V9z" />
                      <circle cx="12" cy="13" r="3" strokeWidth={2} />
                    </svg>
                  </label>

                  <button
                    type="button"
                    onClick={startRecording}
                    className="rounded-xl border border-slate-200 bg-slate-50 p-2.5 text-slate-600 hover:bg-slate-100 hover:text-slate-900 transition-colors shadow-xs"
                    title="Enregistrer une note vocale (micro)"
                    disabled={!convActive}
                  >
                    <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 11a7 7 0 01-7 7m0 0a7 7 0 01-7-7m7 7v4m0 0H8m4 0h4m-4-8a3 3 0 01-3-3V5a3 3 0 116 0v6a3 3 0 01-3 3z" />
                    </svg>
                  </button>

                  <button
                    type="button"
                    onClick={ouvrirSelecteurDossier}
                    className="rounded-xl border border-sky-200 bg-sky-50 px-2.5 py-2 text-sky-700 hover:bg-sky-100 transition-colors shadow-xs text-xs font-bold flex items-center gap-1"
                    title={estModeGfo ? 'Référencer un ticket maintenance GFO' : 'Référencer un dossier client'}
                    disabled={!convActive}
                  >
                    <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" />
                    </svg>
                    <span className="hidden sm:inline">{estModeGfo ? '#Ticket' : '#Dossier'}</span>
                  </button>

                  <input
                    type="text"
                    placeholder="Votre message…"
                    value={texte}
                    onChange={(e) => setTexte(e.target.value)}
                    className="flex-1 rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-sm text-slate-900 shadow-sm outline-none transition-colors focus:border-sky-500"
                  />

                  <Bouton type="submit" disabled={!texte.trim() && photosFichiers.length === 0}>
                    Envoyer
                  </Bouton>
                </div>
              </form>
            )}
          </>
        ) : (
          <div className="flex flex-1 items-center justify-center text-slate-400 text-sm">
            Sélectionnez un canal pour discuter.
          </div>
        )}
      </section>

      {/* Modal Nouvelle discussion privée */}
      {modalNouveau && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 backdrop-blur-sm p-4">
          <form
            onSubmit={lancerDiscussionDirecte}
            className="w-full max-w-sm rounded-xl border border-slate-200 bg-white p-6 shadow-xl space-y-4"
          >
            <h3 className="text-base font-bold text-slate-900">
              Ouvrir une discussion privée
            </h3>
            <p className="text-xs text-slate-500">
              Choisissez un membre de votre entreprise pour échanger en privé 1 à 1.
            </p>

            <label className="block">
              <span className="text-xs font-semibold uppercase tracking-wider text-slate-600">Destinataire :</span>
              <select
                required
                value={destinataireId}
                onChange={(e) => setDestinataireId(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-200 bg-white p-2 text-sm text-slate-900 shadow-sm outline-none focus:border-sky-500"
              >
                <option value="">Choisir un contact</option>
                {contacts.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.nom} ({c.role}{c.ville ? `, ${c.ville.nom}` : ''})
                  </option>
                ))}
              </select>
            </label>

            <div className="flex justify-end gap-2 pt-2">
              <Bouton type="button" variante="neutre" onClick={() => setModalNouveau(false)}>
                Annuler
              </Bouton>
              <Bouton type="submit" disabled={!destinataireId}>
                Ouvrir
              </Bouton>
            </div>
          </form>
        </div>
      )}

      {/* Modal Sélection Dossier à taguer (#DOSSIER) */}
      {modalTagDossier && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 backdrop-blur-sm p-4">
          <div className="w-full max-w-lg rounded-2xl border border-slate-200 bg-white p-5 shadow-2xl space-y-4 max-h-[85vh] flex flex-col">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <div>
                <h3 className="text-base font-bold text-slate-900 flex items-center gap-2">
                  <span>{estModeGfo ? 'Référencer un Ticket Maintenance' : 'Référencer un Dossier'}</span>
                </h3>
                <p className="text-xs text-slate-500">
                  {estModeGfo ? 'Sélectionnez un ticket de votre réseau.' : 'Sélectionnez un dossier de votre entreprise.'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setModalTagDossier(false)}
                className="text-slate-400 hover:text-slate-700 text-lg font-bold p-1"
              >
                &times;
              </button>
            </div>

            <div className="relative">
              <input
                type="text"
                placeholder={estModeGfo ? 'Rechercher par référence ou code...' : 'Rechercher un client ou un dossier...'}
                value={rechercheDossier}
                onChange={(e) => setRechercheDossier(e.target.value)}
                className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2 text-xs text-slate-900 outline-none focus:border-sky-500 focus:bg-white transition-colors"
                autoFocus
              />
            </div>

            <div className="flex-1 overflow-y-auto space-y-2 pr-1 min-h-[220px]">
              {chargementDossiers ? (
                <div className="flex items-center justify-center h-32 text-xs text-slate-400">
                  Chargement des dossiers en cours...
                </div>
              ) : (
                (() => {
                  const q = rechercheDossier.toLowerCase().trim();
                  const filtres = listeDossiers.filter((d) => {
                    if (!q) return true;
                    const nom = ((typeof d.client_nom === 'object' ? d.client_nom?.nom : d.client_nom) || d.client || '').toLowerCase();
                    const id = String(d.id || '').toLowerCase();
                    const ville = (d.ville?.nom || d.ville || '').toLowerCase();
                    const adr = String(d.adresse || '').toLowerCase();
                    return nom.includes(q) || id.includes(q) || ville.includes(q) || adr.includes(q);
                  });

                  if (filtres.length === 0) {
                    return (
                      <div className="flex items-center justify-center h-32 text-xs text-slate-400 italic">
                        Aucun dossier ne correspond à la recherche.
                      </div>
                    );
                  }

                  return filtres.map((d) => {
                    const clientNom = (typeof d.client_nom === 'object' ? d.client_nom?.nom : d.client_nom) || d.client || 'Client inconnu';
                    return (
                      <div
                        key={d.id}
                        onClick={() => insererTagDossier(d)}
                        className="group flex items-center justify-between p-3 rounded-xl border border-slate-200 bg-slate-50/60 hover:bg-sky-50 hover:border-sky-300 transition-all cursor-pointer"
                      >
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-2">
                            <span className="font-mono text-xs font-bold text-sky-700 bg-sky-100 px-2 py-0.5 rounded">
                              #{String(d.id).slice(0, 8)}
                            </span>
                            <span className="font-bold text-slate-900 text-xs truncate">
                              {clientNom}
                            </span>
                            <span className="text-[10px] text-slate-500">
                              {d.ville?.nom || d.ville || ''}
                            </span>
                          </div>
                          <p className="text-[11px] text-slate-500 truncate mt-1">
                            {d.adresse || 'Adresse non spécifiée'}
                          </p>
                        </div>
                        <span className="shrink-0 text-xs font-bold text-sky-600 opacity-0 group-hover:opacity-100 transition-opacity ml-2">
                          + Insérer
                        </span>
                      </div>
                    );
                  });
                })()
              )}
            </div>

            <div className="flex justify-end pt-2 border-t border-slate-100">
              <Bouton type="button" variante="neutre" onClick={() => setModalTagDossier(false)}>
                Fermer
              </Bouton>
            </div>
          </div>
        </div>
      )}

      {/* Modal Aperçu Rapide Dossier / Ticket Tagué (#DOS ou #TKT) */}
      {dossierApercu && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 backdrop-blur-sm p-4">
          <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-6 shadow-2xl space-y-4">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <div>
                <span className="font-mono text-xs font-bold text-sky-700 bg-sky-100 px-2 py-0.5 rounded">
                  {dossierApercu._estTicketGfo
                    ? (dossierApercu.reference || `#${dossierApercu.id}`)
                    : `#${String(dossierApercu.id).slice(0, 8).toUpperCase()}`}
                </span>
                <h3 className="text-base font-bold text-slate-900 mt-1">
                  {dossierApercu._estTicketGfo
                    ? (dossierApercu.element_code || dossierApercu.titre || 'Ticket Maintenance')
                    : ((typeof dossierApercu.client_nom === 'object' ? dossierApercu.client_nom?.nom : dossierApercu.client_nom) || dossierApercu.client || 'Dossier')}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setDossierApercu(null)}
                className="text-slate-400 hover:text-slate-700 text-lg font-bold p-1"
              >
                &times;
              </button>
            </div>

            {dossierApercu._estTicketGfo ? (
              <>
                <div className="grid grid-cols-2 gap-3 text-xs">
                  <div className="bg-slate-50 p-2.5 rounded-xl border border-slate-100">
                    <span className="text-[10px] uppercase font-bold text-slate-400 block">Statut</span>
                    <span className="font-semibold text-sky-700">{dossierApercu.statut || '-'}</span>
                  </div>
                  <div className="bg-slate-50 p-2.5 rounded-xl border border-slate-100">
                    <span className="text-[10px] uppercase font-bold text-slate-400 block">Zone / SRO</span>
                    <span className="font-semibold text-slate-800">{dossierApercu.ville_zone || '-'} · {dossierApercu.sro_code || '-'}</span>
                  </div>
                  <div className="bg-slate-50 p-2.5 rounded-xl border border-slate-100 col-span-2">
                    <span className="text-[10px] uppercase font-bold text-slate-400 block">Objet</span>
                    <span className="font-semibold text-slate-800">{dossierApercu.titre || '-'}</span>
                  </div>
                  <div className="bg-slate-50 p-2.5 rounded-xl border border-slate-100">
                    <span className="text-[10px] uppercase font-bold text-slate-400 block">Prestataire</span>
                    <span className="font-semibold text-slate-800">{dossierApercu.prestataire?.nom || 'Non assigné'}</span>
                  </div>
                  <div className="bg-slate-50 p-2.5 rounded-xl border border-slate-100">
                    <span className="text-[10px] uppercase font-bold text-slate-400 block">Brin / Port</span>
                    <span className="font-semibold text-slate-800">
                      {dossierApercu.fibre_assignee
                        ? `T${dossierApercu.tube_assigne || Math.ceil(dossierApercu.fibre_assignee / 12)} / F${dossierApercu.fibre_assignee}`
                        : (dossierApercu.port_assigne ? `Port P${dossierApercu.port_assigne}` : '-')}
                    </span>
                  </div>
                </div>
                <div className="flex justify-between items-center pt-2 border-t border-slate-100">
                  <a
                    href={`/reseau-ftth?tab=tickets&ticket=${encodeURIComponent(dossierApercu.reference || dossierApercu.id)}`}
                    className="text-xs font-bold text-sky-600 hover:text-sky-800 hover:underline"
                  >
                    Ouvrir la fiche ticket &rarr;
                  </a>
                  <Bouton type="button" onClick={() => setDossierApercu(null)}>
                    Fermer
                  </Bouton>
                </div>
              </>
            ) : (
              <>
                <div className="grid grid-cols-2 gap-3 text-xs">
                  <div className="bg-slate-50 p-2.5 rounded-xl border border-slate-100">
                    <span className="text-[10px] uppercase font-bold text-slate-400 block">Téléphone</span>
                    <span className="font-semibold text-slate-800">{dossierApercu.client_tel || dossierApercu.mobile || 'Non renseigné'}</span>
                  </div>
                  <div className="bg-slate-50 p-2.5 rounded-xl border border-slate-100">
                    <span className="text-[10px] uppercase font-bold text-slate-400 block">Statut</span>
                    <span className="font-semibold text-sky-700">{dossierApercu.statut || 'En cours'}</span>
                  </div>
                  <div className="bg-slate-50 p-2.5 rounded-xl border border-slate-100 col-span-2">
                    <span className="text-[10px] uppercase font-bold text-slate-400 block">Adresse & Ville</span>
                    <span className="font-semibold text-slate-800">{dossierApercu.adresse || 'Non renseignée'} ({dossierApercu.ville?.nom || dossierApercu.ville || 'Non renseignée'})</span>
                  </div>
                  <div className="bg-slate-50 p-2.5 rounded-xl border border-slate-100">
                    <span className="text-[10px] uppercase font-bold text-slate-400 block">FAT / Port</span>
                    <span className="font-semibold text-slate-800">{dossierApercu.fat_ref || 'N/A'} / P{dossierApercu.port ?? 'N/A'}</span>
                  </div>
                  <div className="bg-slate-50 p-2.5 rounded-xl border border-slate-100">
                    <span className="text-[10px] uppercase font-bold text-slate-400 block">SN ONT / MAC</span>
                    <span className="font-semibold text-slate-800">{dossierApercu.ont_sn || dossierApercu.sn || 'Non renseigné'}</span>
                  </div>
                  <div className="bg-slate-50 p-2.5 rounded-xl border border-slate-100 col-span-2">
                    <span className="text-[10px] uppercase font-bold text-slate-400 block">Équipe terrain</span>
                    <span className="font-semibold text-slate-800">{dossierApercu.equipe?.nom || dossierApercu.nom_equipe || 'Non assignée'}</span>
                  </div>
                </div>

                <div className="flex justify-between items-center pt-2 border-t border-slate-100">
                  <a
                    href={`/interventions?recherche=${dossierApercu.id}`}
                    target="_blank"
                    rel="noreferrer"
                    className="text-xs font-bold text-sky-600 hover:text-sky-800 hover:underline"
                  >
                    Ouvrir fiche complète &rarr;
                  </a>
                  <Bouton type="button" onClick={() => setDossierApercu(null)}>
                    Fermer
                  </Bouton>
                </div>
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

function BoutonCanal({ conv, actif, onClick }) {
  return (
    <button
      onClick={onClick}
      className={`w-full flex items-center justify-between rounded-xl px-3 py-2 text-left text-xs transition-colors ${
        actif
          ? 'bg-[#142D4E] text-white font-semibold shadow-xs'
          : 'text-slate-700 hover:bg-slate-200/60'
      }`}
    >
      <div className="truncate pr-2">
        <p className="truncate">{conv.titre}</p>
      </div>
      {conv.non_lus_count > 0 && (
        <span className={`rounded-full px-1.5 py-0.5 text-[10px] font-bold ${
          actif ? 'bg-white text-[#142D4E]' : 'bg-sky-600 text-white'
        }`}>
          {conv.non_lus_count}
        </span>
      )}
    </button>
  );
}
