## O que é um Proxy Host?

Um Proxy Host é a porta de entrada de um serviço web. Os visitantes abrem o seu domínio no NPMpro e o NPMpro encaminha o pedido para o serviço que está por trás. Também pode adicionar TLS (HTTPS) a serviços que não têm o seu próprio. Os Proxy Hosts são a utilização mais comum do NPMpro.

Use **Clonar** no menu do host para copiar um host para uma nova janela de adição. A cópia começa sem os nomes de domínio, porque um domínio só pode pertencer a um host ativo.

### Detalhes

- **Nomes de Domínio**: os nomes que os visitantes usam. Obrigatório. Para um novo certificado, os carateres universais (`*.example.com`) precisam do DNS challenge. O campo sugere os domínios das suas credenciais DNS e os nomes já em uso. Continua a ser possível escrever qualquer outro nome.
- **Descrição**: opcional, uma linha (até 255 caracteres) que diz para que serve o host. Aparece sob os nomes de domínio na lista e a pesquisa encontra-a.
- **Esquema**: como o NPMpro fala com o serviço: `http://`, `https://`, `grpc://`, `grpcs://`, `path` (serve ficheiros ou PHP a partir de uma pasta) ou `empty` (sem upstream). Predefinição `http://`. Uma mudança de esquema desativa as opções que não lhe servem.
- **Hostname / IP / Caminho de Destino**: o endereço do serviço. Pode acrescentar um subcaminho, por exemplo `127.0.0.1/path`. Com `path`, indique antes uma pasta. Monte os seus ficheiros em `/var/www`; só os administradores podem usar uma pasta fora dela. Um nome que comece por `cu_` aponta para um bloco upstream do nginx seu (veja Load balancing na wiki).
- **Porta de Encaminhamento**: opcional. Com `path` é a versão do PHP.
- **Grupo**: uma etiqueta livre que mantém as listas longas arrumadas.
- **Etiquetas**: até 10 etiquetas, por exemplo "Produção" ou "laboratório caseiro". Digite uma etiqueta e pressione Enter; as etiquetas já usadas em qualquer host são sugeridas. Clique em uma etiqueta da lista para mostrar só os hosts que a têm.
- **Opções** (todas desativadas por predefinição):
  - **Enviar cabeçalho noindex e bloquear alguns user agents de bots**: pede aos motores de pesquisa que não indexem o site e bloqueia alguns crawlers.
  - **Desativar CrowdSec AppSec**: desativa o CrowdSec AppSec só para este host. Só tem efeito se o AppSec estiver configurado.
  - **Desativar a deteção de bots**: desativa só a deteção de bots do CrowdSec, para hosts a que se ligam aplicações. As outras verificações do AppSec continuam ativas. Precisa de uma pequena regra no CrowdSec; enquanto faltar, o interruptor fica a cinzento para os administradores, com uma ligação para os passos. Cada location personalizado tem o seu próprio interruptor.
  - **Desativar Buffering de Pedidos**: para upstreams http e https. Mantenha o buffering ativo, a não ser que envie ficheiros grandes por uma ligação rápida e estável. Desativar o buffering de pedidos também desativa o AppSec.
  - **Ativar compressão pelo upstream**: deixa o serviço comprimir as suas próprias respostas. Mantenha desativado, a não ser que o serviço precise. Não para `path` e `empty`.
  - **Ativar fancyindex**: mostra uma lista de ficheiros quando uma pasta não tem ficheiro de índice. Só para `path`.
- **Buffering de Respostas**: como as respostas do serviço chegam ao cliente, para upstreams http e https. **Ativado (auto)** (predefinição) serve para a maioria dos serviços. **Só RAM** nunca escreve respostas em disco. **Desativado** reencaminha-as à medida que chegam, para streams em direto e eventos enviados pelo servidor. Com **(auto)** o serviço pode alterá-lo para uma resposta com o cabeçalho `X-Accel-Buffering`; **(forçado)** ignora esse cabeçalho. Cada location personalizada tem a sua própria escolha.
- **X-Frame-Options**: `SAMEORIGIN` (predefinição), `DENY`, `none` (remove o cabeçalho) ou `upstream` (mantém o que o serviço envia).
- **Auth Request**: coloca um início de sessão ou uma verificação de bots à frente do host (Anubis, Tinyauth, OAuth2 Proxy, VoidAuth, Authelia, Authentik). Predefinição `none`. **Upstream do Auth Request** é opcional; vazio usa o valor predefinido de Definições, Autenticação encaminhada.
- **Listas de Acesso Globais**: **Acesso Público** (predefinição, sem início de sessão) ou **Personalizada**, uma ou mais Listas de Acesso.

Os websockets estão sempre ativos.

### DNS

- **No separador Detalhes**: uma linha **DNS** resume os nomes: quantos chegam a esta instância, apontam para outro lugar ou não têm endereço, e quantos ainda não foram verificados. **Abrir o separador DNS** leva ao separador.
- **Separador DNS**: uma linha por nome de domínio com o seu estado (um ícone e uma palavra) e, se o anfitrião tiver um, o registo que o NPMpro mantém para ele. Um anfitrião novo tem de ser guardado antes de os seus nomes poderem ser verificados.
- **Verificar novamente**: lê outra vez o DNS dos nomes e mostra quando foram verificados pela última vez. A verificação só lê; não altera nada.
- **Criar registo**: os utilizadores que podem gerir registos DNS podem assinalar um nome. Ao guardar, o seu registo é criado no fornecedor de DNS, e a linha indica o que será criado. Se o NPMpro não conseguir confirmar que este servidor responde, confirma você que as portas 80 e 443 chegam a ele.
- **Menu da linha** (os três pontos): **Manter atualizado** (abre a janela do registo de DNS dinâmico para o nome), **Adotar e atualizar**, **Deixar como está** e **Eliminar novamente no fornecedor**, conforme se aplicam ao registo do nome.
- **Nomes que este anfitrião já não tem**: registos de nomes que foram removidos do anfitrião, com as mesmas ações.

O NPMpro verifica os nomes do anfitrião em segundo plano depois de um guardar quando o anfitrião é novo, os seus nomes mudaram ou os seus registos DNS mudaram (um nome marcado, desmarcado ou convertido); a lista e este separador mostram o resultado quando estiver pronto. Qualquer outro guardar não volta a verificar.

Um nome coberto por um wildcard (por exemplo `*.example.com`) pode usar o wildcard ou ter o seu próprio registo. Num anfitrião novo escolha **Usar o wildcard** (o predefinido: nada é criado) ou **Registo próprio**. Num anfitrião guardado, **Converter em registo próprio** cria ao guardar o registo próprio do nome; o wildcard mantém-se. **Converter em wildcard** elimina ao guardar o registo próprio que o NPMpro criou, para que o wildcard volte a responder; um registo adotado nunca é eliminado, por isso não tem Converter em wildcard. Quando um nome já tem outro registo, **Converter em registo próprio** assume-o no mesmo guardar e escreve o endereço deste servidor. Quando o nome tem vários valores ou um CNAME, remova-os primeiro no fornecedor. **Desfazer** reverte uma conversão antes de guardar.

Nada muda no fornecedor se nenhum nome estiver assinalado.

### Locations Personalizados

Uma location envia um caminho do host (por exemplo `/api/`) para outro serviço. Cada uma tem **Ativado**, um caminho com um tipo de correspondência opcional (`=`, `~`, `~*`, `^~` ou `@`), o seu próprio esquema, host, porta, opções, Auth Request e listas de acesso. A sua lista de acesso pode ser **Global**, que usa as listas do host. Não herda o Auth Request do host. Acrescente uma barra final a um caminho, a não ser que queira correspondência por prefixo. Os administradores podem acrescentar configuração nginx personalizada por location com o botão da roda dentada.

### Balanceamento de carga

**Adicionar servidor**, abaixo da linha de encaminhamento, envia um host (ou uma location personalizada) para mais do que um servidor. O seletor **Método** aparece a partir de dois servidores:

- **Round robin**: os servidores recebem por turnos (predefinição).
- **Menos ligações**: o pedido seguinte vai para o servidor com menos ligações abertas. Bom para pedidos longos e websockets.
- **Hash de IP**: o mesmo endereço de cliente chega sempre ao mesmo servidor. Bom para aplicações que mantêm as sessões num só servidor.
- **Hash**: o mesmo, mas sobre o endereço do cliente, o URI do pedido ou o nome do host.
- **Aleatório (duas escolhas)**: escolhe dois servidores ao acaso e usa o que tem menos ligações.

Cada servidor tem as opções **Peso** (um peso maior recebe mais pedidos), **Falhas máx.** e **Tempo de falha**, **Reserva** (só recebe pedidos quando os outros servidores estão indisponíveis) e **Inativo** (não recebe pedidos). A reserva é recusada com hash de IP, hash e aleatório.

Os servidores são retirados após pedidos falhados (falhas máx. dentro do tempo de falha) e voltam depois do tempo de falha. O NPMpro não envia verificações de estado.

Cada servidor usa o esquema e o caminho do host. Não é possível adicionar servidores com o esquema `path` ou `empty`, nem com um host de encaminhamento que comece por `cu_` ou contenha uma variável (`$`). Enquanto o buffering de pedidos está desativado (**Desativar Buffering de Pedidos**), o corpo de um pedido não pode ser repetido noutro servidor. Um upstream `cu_` personalizado continua possível para configurações avançadas (ver Load balancing na wiki).

### TLS

- **Certificado TLS**: Nenhum, Pedir um novo certificado, ou um existente. As opções abaixo precisam de um certificado.
- **Certificado mTLS**: uma autoridade de certificação de clientes. **Tornar mTLS Opcional** deixa entrar visitantes sem certificado. **mTLS ignora o Auth Request** deixa os visitantes com um certificado válido saltar o Auth Request.
- **Forçar HTTPS** redireciona HTTP para HTTPS. **Suporte HTTP/3** permite HTTP/3 (QUIC).
- **HSTS Ativado (2 Anos)**: precisa de Forçar HTTPS. **HSTS Subdomínios+Preload** precisa de HSTS.
- Para um novo certificado: **Reutilizar Chave (não recomendado)** e **Utilizar DNS Challenge**, com fornecedor, credencial e segundos de propagação.

### Páginas

**Modo de manutenção** mostra a página de manutenção (503) a todos os visitantes deste host, exceto às verificações do Let's Encrypt; desative-o para repor o site. **Página não encontrada** (404), **Erro do upstream** (502, 503, 504) e **Manutenção** (503) escolhem o que os visitantes veem: **Definição global** (a página de Definições, Páginas de destino), a versão do NPMpro dessa página (**Página de erro 404**, **Página «Site indisponível»**, **Página de manutenção**), uma **Página personalizada** só para este host (cole ou carregue um ficheiro HTML) ou a resposta própria do site. «O erro próprio do upstream» deixa os erros JSON de uma API como estão. Um 401 ou 403 do próprio upstream passa sempre.

### Avançado

Configuração nginx personalizada para o host inteiro (bloco server) e para a location principal `location /`. Só os administradores a podem alterar.

### Limite de taxa

No separador **Avançado**. O cartão **Limite de taxa** começa fechado e mostra um resumo: **Desativado**, ou **Ativado** com a taxa e a rajada, o estado e **simulação**. O interruptor no seu título ativa o limite (cada IP de cliente tem o seu próprio limite, e os pedidos acima recebem um erro) e abre o cartão. O limite está desativado até o ativar.

- **Predefinição**: Estrito, Normal, Flexível ou API preenchem a taxa, a rajada e o tratamento dos pedidos em excesso. Alterar um valor à mão passa a predefinição para Personalizado.
- **Taxa**: quantos pedidos por segundo ou por minuto um cliente pode enviar.
- **Rajada**: pedidos extra acima da taxa que um cliente pode enviar de uma vez (de 0 a 10000). Os pedidos além da rajada são recusados.
- **Predefinição**, **Taxa** e **Rajada** vêm primeiro. **Mais opções** contém o resto e mostra na sua linha o que contém; abre-se sozinho quando um dos seus valores não é o predefinido (a predefinição **API** define **Atraso após**) e quando um guardar é recusado por causa de um deles.
- **Pedidos em excesso**: o que acontece aos pedidos dentro da rajada. **Servir de imediato** serve-os logo. **Atrasar todos** abranda cada pedido acima da taxa até à taxa. **Atraso após** serve de imediato os primeiros N pedidos acima da taxa e abranda os seguintes; N é o número do atraso, de 1 até à rajada menos 1.
- **Estado**: os pedidos recusados recebem 429 Too Many Requests ou 503 Service Unavailable. Com 503 os visitantes veem a página de erro do upstream do anfitrião quando existe uma.
- **Exclusões**: endereços IP ou intervalos CIDR (um por linha, no máximo 100) que nunca são limitados.
- **Limitar também os endereços privados**: desativado por predefinição, por isso os endereços privados e locais nunca são limitados, tal como as regras por país.
- **Apenas contar e registar** (simulação): conta e regista mas não recusa nada, para experimentar primeiro um limite. As linhas de simulação nunca provocam um banimento do CrowdSec.

Atrás de outro proxy, defina primeiro os **IPs de proxy de confiança** (Definições, Rede). Caso contrário todos os visitantes partilham o endereço do proxy e um só limite atinge todos.

Cada localização personalizada tem uma escolha **Limite**: **Limite do anfitrião**, **Limite próprio** (a sua própria taxa, rajada e o resto) ou **Sem limite**. Ative primeiro o limite do anfitrião para definir o de uma localização. Em **Limite próprio**, **Pedidos em excesso** está em **Mais opções**.

O CrowdSec pode banir clientes que atingem um limite repetidamente (cenário nginx-req-limit-exceeded): adicione o registo de erros do nginx à sua acquisition. Mais na wiki: Rate limiting e CrowdSec.
