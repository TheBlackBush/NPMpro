## O que é um 404 Host?

Um *404 Host* é simplesmente um host configurado para apresentar uma página 404.

Isto pode ser útil quando o teu domínio aparece em motores de busca e queres fornecer
uma página de erro mais agradável ou indicar especificamente aos indexadores de pesquisa
que as páginas desse domínio já não existem.

Outra vantagem é permitir consultar os registos de acessos a este host e ver os referenciadores.

Uma **Descrição** opcional (uma linha) diz para que serve o host; aparece sob os nomes de domínio na lista. As **Etiquetas** (até 10) identificam o host; clique em uma delas na lista para filtrar por ela.

**Página** (404) escolhe o que os visitantes veem: **Definição global** (a página 404 de Definições, Páginas de destino), a **Página de erro 404** ou uma **Página personalizada** só para este host (cole ou carregue um ficheiro HTML).

### DNS

- **No separador Detalhes**: uma linha **DNS** resume os nomes: quantos chegam a esta instância, apontam para outro lugar ou não têm endereço, e quantos ainda não foram verificados. **Abrir o separador DNS** leva ao separador.
- **Separador DNS**: uma linha por nome de domínio com o seu estado (um ícone e uma palavra) e, se o anfitrião tiver um, o registo que o NPMpro mantém para ele. Um anfitrião novo tem de ser guardado antes de os seus nomes poderem ser verificados.
- **Verificar novamente**: lê outra vez o DNS dos nomes e mostra quando foram verificados pela última vez. A verificação só lê; não altera nada.
- **Criar registo**: os utilizadores que podem gerir registos DNS podem assinalar um nome. Ao guardar, o seu registo é criado no fornecedor de DNS, e a linha indica o que será criado. Se o NPMpro não conseguir confirmar que este servidor responde, confirma você que as portas 80 e 443 chegam a ele.
- **Menu da linha** (os três pontos): **Adotar e atualizar**, **Deixar como está** e **Eliminar novamente no fornecedor**, conforme se aplicam ao registo do nome.
- **Nomes que este anfitrião já não tem**: registos de nomes que foram removidos do anfitrião, com as mesmas ações.

O NPMpro verifica os nomes do anfitrião em segundo plano depois de um guardar quando o anfitrião é novo, os seus nomes mudaram ou os seus registos DNS mudaram (um nome marcado, desmarcado ou convertido); a lista e este separador mostram o resultado quando estiver pronto. Qualquer outro guardar não volta a verificar.

Um nome coberto por um wildcard (por exemplo `*.example.com`) pode usar o wildcard ou ter o seu próprio registo. Num anfitrião novo escolha **Usar o wildcard** (o predefinido: nada é criado) ou **Registo próprio**. Num anfitrião guardado, **Converter em registo próprio** cria ao guardar o registo próprio do nome; o wildcard mantém-se. **Converter em wildcard** elimina ao guardar o registo próprio que o NPMpro criou, para que o wildcard volte a responder; um registo adotado nunca é eliminado, por isso não tem Converter em wildcard. Quando um nome já tem outro registo, **Converter em registo próprio** assume-o no mesmo guardar e escreve o endereço deste servidor. Quando o nome tem vários valores ou um CNAME, remova-os primeiro no fornecedor. **Desfazer** reverte uma conversão antes de guardar.

Nada muda no fornecedor se nenhum nome estiver assinalado.

### Limite de taxa

No separador **Avançado**. O cartão **Limite de taxa** começa fechado e mostra um resumo: **Desativado**, ou **Ativado** com a taxa e a rajada, o estado e **simulação**. O interruptor no seu título ativa o limite (cada IP de cliente tem o seu próprio limite, e os pedidos acima recebem um erro) e abre o cartão. Está desativado até o ativar.

- **Taxa** e **Rajada**: quantos pedidos por segundo ou por minuto um cliente pode enviar e quantos extra pode enviar de uma vez. **Predefinição** preenche valores comuns.
- **Pedidos em excesso**: **Servir de imediato**, **Atrasar todos** (abranda cada pedido acima da taxa até à taxa) ou **Atraso após** (os primeiros N pedidos acima da taxa são servidos de imediato e os seguintes abrandados; N é o número do atraso, de 1 até à rajada menos 1). Os pedidos além da rajada são recusados.
- **Estado**: os pedidos recusados recebem 429 Too Many Requests ou 503 Service Unavailable.
- As **Exclusões** nunca são limitadas; os endereços privados só se marcar **Limitar também os endereços privados**.
- **Apenas contar e registar** conta e regista mas não recusa nada, e nunca provoca um banimento do CrowdSec.

**Pedidos em excesso**, **Estado**, **Apenas contar e registar**, **Exclusões** e **Limitar também os endereços privados** estão em **Mais opções**.

Atrás de outro proxy, defina primeiro os **IPs de proxy de confiança** (Definições, Rede), ou todos os visitantes partilham o endereço do proxy. Mais na wiki: Rate limiting e CrowdSec.
