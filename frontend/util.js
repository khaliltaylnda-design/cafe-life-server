'use strict';

// frontend/util.js — أدوات مشتركة للواجهة (بدون أي اعتمادية خارجية)

var U = (function () {
  function $(id) { return document.getElementById(id); }

  function el(tag, cls, text) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text !== undefined && text !== null) e.textContent = String(text);
    return e;
  }

  function clearNode(node) {
    while (node && node.firstChild) node.removeChild(node.firstChild);
  }

  function fmt(n) {
    n = Number(n);
    if (!isFinite(n)) return '0';
    try { return n.toLocaleString('en-US'); } catch (e) { return String(n); }
  }

  function fmtClock(ms) {
    ms = Math.max(0, Math.floor(Number(ms) || 0));
    var s = Math.floor(ms / 1000);
    var m = Math.floor(s / 60);
    s = s % 60;
    if (s < 10) s = '0' + s;
    return m + ':' + s;
  }

  function clamp(n, a, b) {
    n = Number(n);
    if (n < a) return a;
    if (n > b) return b;
    return n;
  }

  function when(iso) {
    try {
      var d = new Date(iso);
      if (isNaN(d.getTime())) return '';
      return d.toLocaleString('ar-TN');
    } catch (e) { return String(iso || ''); }
  }

  // تنظيف نص الشات (نفس منطق السيرفر + حماية الحقن)
  function cleanChat(s) {
    return String(s == null ? '' : s)
      .replace(/[\u0000-\u001f\u007f<>]/g, '')
      .trim()
      .slice(0, 80);
  }

  function toggle(node, show) {
    if (node) node.hidden = !show;
  }

  return {
    $: $, el: el, clearNode: clearNode, fmt: fmt, fmtClock: fmtClock,
    clamp: clamp, when: when, cleanChat: cleanChat, toggle: toggle
  };
})();
