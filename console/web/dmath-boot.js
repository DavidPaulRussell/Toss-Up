// Netplay pages (?net=host|join|peer|star) switch Math to the deterministic library before the game builds its map or simulates.
// Single-player pages never get here (no ?net=), so their Math stays native and their behaviour is unchanged. ?ndm=0 disables (tests).
(function () { try { const q = new URLSearchParams(location.search); if (["host", "join", "peer", "star"].includes(q.get("net")) && q.get("ndm") !== "0" && window.TU_DMATH) window.TU_DMATH.install(); } catch (e) {} })();
