'use strict';

// frontend/voice-client.js — الصوت: WebRTC mesh حسب voice.js الحقيقي.
// من السيرفر نتو:
//   init { ice }                  -> خوادم ICE/TURN
//   voice:peers { table, peers }   -> اللي في طاولتي فقط (السيرفر يحدد حسب الكرسي)
//   voice:denied { reason }
//   signal { from, data:{sdp, candidate, type} }
// للسيرفر نبعتو:
//   voice:sync                      -> نطلبو القائمة
//   signal { to, data:{ sdp:JSON, candidate:JSON, type } }
// الصوت يضعف كي يبعد اللاعب (حسب المكان في المشهد).

var Voice = (function () {
  var stream = null;
  var micOn = false;
  var muted = false;
  var peers = [];              // آخر قائمة ids
  var pcs = new Map();         // peerId -> {pc, audio, queue, remoteSet}
  var volumeTimer = 0;

  function destroy() {
    micOn = false;
    peers = [];
    pcs.forEach(function (c) { closePc(c); });
    pcs.clear();
    if (stream) {
      stream.getTracks().forEach(function (t) { try { t.stop(); } catch (e) {} });
      stream = null;
    }
    if (volumeTimer) { clearInterval(volumeTimer); volumeTimer = 0; }
  }

  function closePc(c) {
    if (!c) return;
    try { if (c.pc) c.pc.close(); } catch (e) {}
    if (c.audio) { c.audio.srcObject = null; if (c.audio.parentNode) c.audio.parentNode.removeChild(c.audio); }
  }

  function isOn() { return micOn; }

  async function toggleMic() {
    if (micOn) {
      destroy();
      return false;
    }
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true
        },
        video: false
      });
    } catch (e) {
      var msg = 'ما نجمناش نفتحو المايك';
      if (e && e.name === 'NotAllowedError') msg = 'منعت المايك — سوّي الإذن في المتصفح';
      if (e && e.name === 'NotFoundError') msg = 'ما فماش مايك في الجهاز';
      throw new Error(msg);
    }
    micOn = true;
    Net.send({ type: 'voice:sync' });
    startVolumeTicker();
    return true;
  }

  function muteToggle() {
    muted = !muted;
    if (stream) {
      stream.getAudioTracks().forEach(function (t) { t.enabled = !muted; });
    }
    return muted;
  }

  // ---------- الأقران ----------

  function onPeers(d) {
    var list = Array.isArray(d.peers) ? d.peers : [];
    peers = list;
    if (!micOn) return;
    // نخدم أولاً: نقفل اللي مشا
    var keep = new Set(list);
    pcs.forEach(function (c, id) {
      if (!keep.has(id)) {
        closePc(c);
        pcs.delete(id);
      }
    });
    // نفتحو للجدد — العرض يعمله فقط اللي id أصغر (باش ما يقعوش عروض متزامنة)
    var myId = Net.my.id || '';
    list.forEach(function (id) {
      if (!pcs.has(id) && myId && myId < id) startCall(id);
    });
  }

  function startVolumeTicker() {
    if (volumeTimer) clearInterval(volumeTimer);
    volumeTimer = setInterval(function () {
      var mine = Cafe.myPos();
      pcs.forEach(function (c, id) {
        var p = Cafe.posOf(id);
        if (!p || !c.audio) return;
        var dist = Math.hypot(p.x - mine.x, p.z - mine.z);
        var v = U.clamp(1 - (dist - 1) / 8, 0.05, 1);
        c.audio.volume = v;
      });
    }, 400);
  }

  // ---------- WebRTC ----------

  function makePc(peerId) {
    var pc = new RTCPeerConnection({ iceServers: (Net.my.ice && Net.my.ice.length) ? Net.my.ice : [] });
    var audio = document.createElement('audio');
    audio.autoplay = true;
    audio.style.display = 'none';
    document.body.appendChild(audio);
    var c = { pc: pc, audio: audio, queue: [], remoteSet: false };
    pcs.set(peerId, c);

    if (stream) {
      try {
        stream.getTracks().forEach(function (t) { pc.addTrack(t, stream); });
      } catch (e) { console.error('[voice addTrack]', e && e.message); }
    }

    pc.onicecandidate = function (e) {
      if (e.candidate) {
        Net.send({
          type: 'signal', to: peerId,
          data: {
            candidate: JSON.stringify({
              candidate: e.candidate.candidate,
              sdpMid: e.candidate.sdpMid,
              sdpMLineIndex: e.candidate.sdpMLineIndex
            })
          }
        });
      }
    };
    pc.ontrack = function (e) {
      if (c.audio.srcObject !== e.streams[0]) {
        c.audio.srcObject = e.streams[0];
        var p = c.audio.play();
        if (p && p.catch) p.catch(function () {});
      }
    };
    pc.onconnectionstatechange = function () {
      if (['failed', 'closed', 'disconnected'].indexOf(pc.connectionState) >= 0) {
        var myId = Net.my.id || '';
        closePc(c);
        pcs.delete(peerId);
        if (micOn && peers.indexOf(peerId) >= 0 && myId && myId < peerId) {
          setTimeout(function () {
            if (micOn && peers.indexOf(peerId) >= 0 && !pcs.has(peerId)) startCall(peerId);
          }, 2000);
        }
      }
    };
    return c;
  }

  async function startCall(peerId) {
    if (!micOn || pcs.has(peerId)) return;
    try {
      var c = makePc(peerId);
      var offer = await c.pc.createOffer();
      await c.pc.setLocalDescription(offer);
      Net.send({
        type: 'signal', to: peerId,
        data: { sdp: JSON.stringify(c.pc.localDescription), type: 'offer' }
      });
    } catch (e) {
      console.error('[voice offer]', e && e.message);
    }
  }

  function onSignal(d) {
    if (!micOn) return;
    var from = d.from;
    var data = d.data || {};
    if (!from || from === Net.my.id) return;

    var myId = Net.my.id || '';

    if (data.sdp) {
      var desc;
      try {
        if (typeof data.sdp === 'string') desc = JSON.parse(data.sdp);
        else desc = data.sdp;
      } catch (e) { return; }
      if (!desc || !desc.type) return;
      if (desc.type === 'offer') {
        var c = pcs.get(from);
        if (!c) {
          // نجاوبو فقط إذا نحنا مين عنانا الأولوية (id أصغر ما يبعثش عرض)
          c = makePc(from);
        }
        handleSdp(from, desc);
      } else if (desc.type === 'answer') {
        handleSdp(from, desc);
      }
    } else if (data.candidate) {
      var cand;
      try {
        if (typeof data.candidate === 'string') cand = JSON.parse(data.candidate);
        else cand = data.candidate;
      } catch (e) { return; }
      var c2 = pcs.get(from);
      if (!c2) {
        if (myId && myId < from) startCall(from);
        c2 = pcs.get(from);
        if (!c2) return;
      }
      queueCandidate(c2, cand);
    }
  }

  async function handleSdp(from, desc) {
    var c = pcs.get(from);
    if (!c) return;
    try {
      await c.pc.setRemoteDescription(new RTCSessionDescription(desc));
      c.remoteSet = true;
      flushCandidates(c);
      if (desc.type === 'offer') {
        var answer = await c.pc.createAnswer();
        await c.pc.setLocalDescription(answer);
        Net.send({
          type: 'signal', to: from,
          data: { sdp: JSON.stringify(c.pc.localDescription), type: 'answer' }
        });
      }
    } catch (e) {
      console.error('[voice sdp]', e && e.message);
    }
  }

  function queueCandidate(c, cand) {
    if (c.remoteSet) addCandidate(c.pc, cand);
    else c.queue.push(cand);
  }

  function flushCandidates(c) {
    while (c.queue.length) {
      addCandidate(c.pc, c.queue.shift());
    }
  }

  function addCandidate(pc, cand) {
    try {
      var init = { candidate: cand.candidate };
      if (cand.sdpMid != null) init.sdpMid = cand.sdpMid;
      if (cand.sdpMLineIndex != null) init.sdpMLineIndex = cand.sdpMLineIndex;
      var p = pc.addIceCandidate(new RTCIceCandidate(init));
      if (p && p.catch) p.catch(function (e) { console.error('[voice ice]', e && e.message); });
    } catch (e) {
      console.error('[voice iceAdd]', e && e.message);
    }
  }

  function onPeerLeft(id) {
    var c = pcs.get(id);
    if (c) {
      closePc(c);
      pcs.delete(id);
    }
    var i = peers.indexOf(id);
    if (i >= 0) peers.splice(i, 1);
  }

  function peerCount() { return peers.length; }

  return {
    toggleMic: toggleMic,
    muteToggle: muteToggle,
    isOn: isOn,
    isMuted: function () { return muted; },
    onPeers: onPeers,
    onSignal: onSignal,
    onPeerLeft: onPeerLeft,
    destroy: destroy,
    peerCount: peerCount
  };
})();
