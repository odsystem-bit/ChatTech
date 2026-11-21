import { useEffect, useRef, useState } from 'react';
import { api } from '../api.js';
import { useAuth } from '../auth.jsx';
import { Badge, Bouton, useCharge } from '../components/ui.jsx';

function AudioPlayerConsole({ audioUrl, duration, isMine }) {
  const [isPlaying, setIsPlaying] = useState(false);
  const [progress, setProgress] = useState(0);
  const [currentTime, setCurrentTime] = useState(0);
  const audioRef = useRef(null);

  const cleanUrl = audioUrl ? audioUrl.replace(/^https?:\/\/[^\/]+\/storage\//i, '/storage/') : '';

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
  const [photoFichier, setPhotoFichier] = useState(null);
  const [photoApercu, setPhotoApercu] = useState(null);
  const [envoi, setEnvoi] = useState(false);
  const [modalNouveau, setModalNouveau] = useState(false);
  const [destinataireId, setDestinataireId] = useState('');

  const fileInputRef = useRef(null);
  const messagesEndRef = useRef(null);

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

  // Charger les messages du canal actif + polling régulier (toutes les 4 secondes)
  useEffect(() => {
    if (!convActive?.id) return;

    let monte = true;
    async function chargerMessages() {
      try {
        const res = await api.get(`/messagerie/conversations/${convActive.id}/messages`);
        if (monte) {
          setMessages(res.messages ?? []);
        }
      } catch (err) {
        console.error('Erreur chargement messages', err);
      }
    }

    chargerMessages();
    const timer = setInterval(chargerMessages, 2500);

    return () => {
      monte = false;
      clearInterval(timer);
    };
  }, [convActive?.id]);

  // Défilement automatique vers le bas
  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages]);

  function gererPhoto(e) {
    const file = e.target.files?.[0];
    if (file) {
      setPhotoFichier(file);
      setPhotoApercu(URL.createObjectURL(file));
    }
  }

  function annulerPhoto() {
    setPhotoFichier(null);
    setPhotoApercu(null);
    if (fileInputRef.current) fileInputRef.current.value = '';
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

        const audioFile = new File([audioBlob], `vocal_${Date.now()}.${ext}`, { type: mimeType });

        setEnvoi(true);
        const formData = new FormData();
        formData.append('audio', audioFile);
        formData.append('audio_duree', String(duration));

        const token = localStorage.getItem('chaptech.token') || '';
        const reponse = await fetch(`/api/v1/messagerie/conversations/${convActive.id}/messages`, {
          method: 'POST',
          headers: token ? { Authorization: `Bearer ${token}` } : {},
          body: formData,
        });

        if (!reponse.ok) throw new Error("Échec de l'envoi de la note vocale");
        const nouveau = await reponse.json();
        setMessages((prev) => [...prev, nouveau]);
        conversations.recharger();
      } catch (err) {
        alert(err.message ?? "Erreur lors de l'envoi de la note vocale");
      } finally {
        setEnvoi(false);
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
    if (!texte.trim() && !photoFichier) return;
    if (!convActive?.id) return;

    setEnvoi(true);
    try {
      if (photoFichier) {
        const formData = new FormData();
        if (texte.trim()) formData.append('contenu', texte.trim());
        formData.append('photo', photoFichier);

        const token = localStorage.getItem('chaptech.token') || '';
        const headers = { Accept: 'application/json' };
        if (token) headers['Authorization'] = `Bearer ${token}`;

        // Appel direct fetch avec FormData pour préserver le fichier
        const reponse = await fetch(`/api/v1/messagerie/conversations/${convActive.id}/messages`, {
          method: 'POST',
          headers,
          body: formData,
        });
        const resData = await reponse.json().catch(() => null);
        if (!reponse.ok) throw new Error(resData?.error || resData?.message || 'Échec upload photo');
        setMessages((prev) => [...prev, resData]);
      } else {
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
          created_at: new Date().toISOString(),
          _pending: true,
        };
        setMessages((prev) => [...prev, msgOptimiste]);

        try {
          const nouveau = await api.post(`/messagerie/conversations/${convActive.id}/messages`, {
            contenu: texteAEnvoyer,
          });
          setMessages((prev) => prev.map((m) => m.id === tempId ? nouveau : m));
        } catch (postErr) {
          setMessages((prev) => prev.filter((m) => m.id !== tempId));
          setTexte(texteAEnvoyer);
          throw postErr;
        }
      }

      setTexte('');
      annulerPhoto();
      conversations.recharger();
    } catch (err) {
      alert(err.message ?? 'Erreur envoi message');
    } finally {
      setEnvoi(false);
    }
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
    <div className="flex h-[calc(100vh-6.5rem)] overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
      {/* 1. Colonne de gauche : Canaux et discussions */}
      <aside className="w-80 flex-shrink-0 flex flex-col border-r border-slate-200 bg-slate-50/70">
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

        <div className="flex-1 overflow-y-auto p-3 space-y-4">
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
      <section className="flex flex-1 flex-col overflow-hidden bg-white">
        {convActive ? (
          <>
            {/* En-tête de la discussion active */}
            <header className="flex items-center justify-between border-b border-slate-200 bg-white px-6 py-3 shadow-xs">
              <div>
                <h3 className="font-bold text-slate-900 flex items-center gap-2">
                  <span>{convActive.titre}</span>
                  <Badge valeur={convActive.type} />
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  {convActive.membres?.length ?? 0} membres connectés dans ce canal
                </p>
              </div>
            </header>

            {/* Zone des messages */}
            <div className="flex-1 overflow-y-auto p-6 space-y-4 bg-slate-50/30">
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
                      <div className="my-1">
                        <AudioPlayerConsole
                          audioUrl={m.audio_url}
                          duration={m.audio_duree}
                          isMine={m.est_moi}
                        />
                      </div>
                    )}

                    {/* Texte du message */}
                    {m.contenu && <p className="whitespace-pre-wrap">{m.contenu}</p>}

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

            {/* Aperçu de la photo sélectionnée avant envoi */}
            {photoApercu && (
              <div className="flex items-center gap-3 border-t border-slate-200 bg-slate-50 p-2.5 px-6">
                <div className="relative">
                  <img
                    src={photoApercu}
                    alt="Aperçu"
                    className="h-16 w-16 rounded-lg object-cover border border-slate-200"
                  />
                  <button
                    onClick={annulerPhoto}
                    className="absolute -top-1.5 -right-1.5 rounded-full bg-rose-600 text-white p-0.5 w-4 h-4 flex items-center justify-center font-bold text-xs"
                  >
                    &times;
                  </button>
                </div>
                <span className="text-xs text-slate-700 truncate">{photoFichier?.name}</span>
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
                <div className="flex items-center gap-3">
                  <input
                    type="file"
                    accept="image/*"
                    ref={fileInputRef}
                    onChange={gererPhoto}
                    className="hidden"
                    id="chat-photo-input"
                  />
                  <label
                    htmlFor="chat-photo-input"
                    className="cursor-pointer rounded-xl border border-slate-200 bg-slate-50 p-2.5 text-slate-600 hover:bg-slate-100 hover:text-slate-900 transition-colors shadow-xs"
                    title="Ajouter une image"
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
                    disabled={envoi || !convActive}
                  >
                    <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 11a7 7 0 01-7 7m0 0a7 7 0 01-7-7m7 7v4m0 0H8m4 0h4m-4-8a3 3 0 01-3-3V5a3 3 0 116 0v6a3 3 0 01-3 3z" />
                    </svg>
                  </button>

                  <input
                    type="text"
                    placeholder="Écrivez votre message… (Entrée pour envoyer)"
                    value={texte}
                    onChange={(e) => setTexte(e.target.value)}
                    className="flex-1 rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-sm text-slate-900 shadow-sm outline-none transition-colors focus:border-sky-500"
                  />

                  <Bouton type="submit" disabled={envoi || (!texte.trim() && !photoFichier)}>
                    {envoi ? '…' : 'Envoyer'}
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
                <option value="">— Choisir un contact —</option>
                {contacts.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.nom} ({c.role}{c.ville ? ` - ${c.ville.nom}` : ''})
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
