# Uppdatera befintlig Graph Explorer-vy genom MCP

## Målsättning

Lägg till stöd för att expandera den markerade noden i en befintlig Graph Explorer-vy istället för att visa resultatet i en ny vy.

När användaren markerar en station ska det vara möjligt att köra en ny fråga som:

- använder den markerade stationens ID eller unika egenskap
- följer endast direkt närliggande stationer via `SECTION`-relationer
- inte använder `StopTime`, `Trip`, `Route` eller andra tågstops-relationsvägar
- lägger till resultaten i den befintliga grafvyn
- behåller befintliga noder och relationer
- uppdaterar vyn på plats

Exempel på markerad station från Graph Explorer:

- Label: `Stop`
- ID: `4:rl-id:n6557`
- Namn: `Lottefors`
- Signature: `LOT`

## Nuvarande begränsning

Dagens MCP-verktyg kan:

- läsa den markerade noden med `get_selection`
- läsa den aktuella frågan med `get_view_query`
- köra en Cypher-fråga med `query_cypher`
- visa resultatet i en ny vy med `show_result`

Det finns däremot inget MCP-verktyg som kan:

- identifiera en befintlig vy med ett stabilt ID
- uppdatera den befintliga vyn
- lägga till nya noder och relationer i den befintliga vyn
- ange att resultatet ska mergeas eller ersätta innehållet i en viss vy

`show_result` öppnar för närvarande en ny vy.

## Nödvändiga steg

### 1. Införa stabil vy-identifikation

Skapa ett stabilt `view_id` för varje Graph Explorer-vy.

Vy-ID:t ska:

- vara unikt
- vara stabilt under uppdateringar
- kunna användas av både MCP-servern och Graph Explorer-hosten
- vara sessions-/användarskopat
- inte kunna användas för att uppdatera en annan användares vy

`get_selection`, `get_view_query` och uppdateringsoperationer bör kunna kopplas till samma vy-ID.

### 2. Lägga till en MCP-operation för uppdatering

Inför en MCP-operation, exempelvis:

```text
update_view(view_id, query, mode)
```

eller:

```text
expand_view(view_id, node_id, relationship_type)
```

Operationen ska kunna uppdatera den angivna befintliga vyn.

För en generell lösning bör den ta emot:

- `view_id`
- Cypher-frågan eller en strukturerad expanderingsbegäran
- merge-/replace-läge
- eventuellt begränsningar för relationstyp och hopp

### 3. Definiera merge- och replace-semantik

För expansion ska innehållet i den befintliga vyn behållas och nya noder/relationer läggas till.

Det måste vara tydligt om operationen:

- `merge`: lägger till nya element utan att ta bort befintliga
- `replace`: ersätter hela grafen i vyn
- `focus`: visar en ny graf men behåller den markerade noden

För den önskade funktionen ska `merge` användas.

### 4. Hantera vy-state

MCP-servern eller Graph Explorer-hosten måste hålla reda på:

- vilka noder som finns i den angivna vyn
- vilka relationer som finns i vyn
- vilken nod som är markerad
- vilken fråga som senast kördes
- vilket vy-ID som hör till vyn

Noder och relationer ska kunna matchas på stabila ID:n så att samma nod inte läggs till flera gånger vid upprepade expansioner.

### 5. Koppla markerad nod till nästa fråga

Den markerade noden ska kunna användas som startpunkt i nästa fråga.

För den markerade Lottefors-noden bör frågan kunna utgå från:

- `id` eller stabilt intern ID
- eller en unik egenskap, exempelvis `signature: 'LOT'`

Servern bör kontrollera att noden finns i den angivna vyn innan den expanderas.

### 6. Implementera `SECTION`-expansion

För en markerad station ska den nya frågan följa endast direkt närliggande `SECTION`-relationer.

Exempel på önskad typ av fråga:

```cypher
MATCH (selected:Stop)
WHERE selected.signature = 'LOT'
MATCH (selected)-[:SECTION]-(neighbor:Stop)
RETURN selected, neighbor
```

Frågan ska inte följa:

- `AT`
- `NEXT_STOP`
- `HAS_STOP_TIME`
- `HAS_TRIP`
- `HAS_ROUTE`

I detta läge ska endast stationer och `SECTION`-relationer visas.

### 7. Uppdatera befintlig vy

När MCP-operationen har fått resultatet ska den:

- hitta rätt vy via `view_id`
- mergea nya noder och relationer i den befintliga grafvyn
- behålla befintlig vy-state
- behålla eller uppdatera markeringen enligt den angivna semantiken
- inte öppna en ny vy

Om vyn inte finns ska operationen ge ett tydligt fel, till exempel:

```text
View not found or no longer available
```

### 8. Säkerhet och behörighet

Före uppdatering ska servern kontrollera att:

- `view_id` finns
- användaren har rätt att uppdatera vyn
- vyn tillhör rätt session/användare
- den markerade noden finns i vyn
- den begärda relationstypen är tillåten

En obehörig eller ogiltig vy-ID ska inte leda till att någon annan vy uppdateras.

### 9. Felhantering

Operationen ska ge tydliga fel för:

- okänd eller utgången vy
- saknad markerad nod
- noden finns inte i den angivna vyn
- ogiltig Cypher-fråga
- otillåten relationstyp
- fel vid merge av graf-state
- fel vid kommunikation mellan MCP-servern och Graph Explorer-hosten

Fel ska inte visas som en lyckad uppdatering.

## Acceptanskriterier

- En användare kan markera `Lottefors (LOT)` i en befintlig vy.
- Användaren kan begära expansion av den markerade stationen.
- MCP-servern får rätt `view_id` och markerad nod.
- Endast direkt angränsande `Stop`-noder via `SECTION` returneras.
- Inga `StopTime`-noder eller tågstops-relationsvägar används.
- Resultatet mergeas i den befintliga vyn.
- Befintliga noder och relationer försvinner inte.
- Ingen ny vy öppnas.
- Upprepade expansioner lägger inte till duplicerade noder eller relationer.
- Ogiltiga eller obehöriga vy-ID:n ger tydliga fel.
