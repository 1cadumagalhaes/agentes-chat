GitHub é um painel dos repositórios em que o seu time trabalha: a última execução de workflow de cada um na branch padrão, os pull requests abertos com os checks deles, as execuções recentes de workflow e as issues abertas. As pessoas adicionam os repositórios aqui. Os agentes que você permitir respondem "o build está verde na main?" ou "quais pull requests esperam revisão?", e podem pedir para reexecutar os jobs que falharam, o que uma pessoa aprova antes.

O token: a extensão lê o GitHub com um token que alguém que gerencia credenciais adiciona depois de instalar, em Configurações › Extensões, onde a linha do GitHub mostra Adicionar chave (depois, no menu da linha › Serviços de fora). O token fica no Cofre do workspace, só é enviado para api.github.com e só é usado pelas pessoas e pelos agentes que podem usá-lo ali. Nenhum navegador ou celular vê o token, e o app mostra só os quatro últimos caracteres. Ao salvar, o app pergunta ao GitHub com quem o token entra, e a linha passa a dizer "Conectado como" com esse login do GitHub.

Para criar o token, no GitHub abra Settings › Developer settings › Personal access tokens › Fine-grained tokens › Generate new token e então:
- Resource owner: o usuário ou a organização dona dos repositórios. Uma organização pode precisar primeiro permitir tokens fine-grained, ou aprovar este.
- Repository access: Only select repositories, e escolha os que você vai adicionar aqui. Um basta para começar.
- Repository permissions, só leitura: Metadata (Read, sempre ligado), Pull requests (Read), Issues (Read) e Actions (Read).
- Para reexecutar os jobs que falharam pelo app, deixe Actions em Read and write. Sem isso todo o resto funciona, e o botão "Reexecutar os jobs que falharam" diz o que falta.
- Expiration: escolha uma. Três dias antes, quem gerencia credenciais recebe um aviso. Quando expira, as telas dizem que o GitHub recusou a chave até alguém trocá-la.

Os checks aqui são as execuções de workflow do GitHub Actions. O GitHub não deixa tokens fine-grained lerem os check runs que outros serviços publicam num commit, então esses não aparecem.

Quem vê o quê: todo mundo que pode usar o token no Cofre vê o que ele consegue ler nos repositórios adicionados aqui, os privados também, e o mesmo vale para os agentes que você permitir. Instale num workspace onde isso não seja problema, e dê ao token acesso só aos repositórios que você quer aqui.

Os limites do GitHub: o GitHub permite 5.000 pedidos por hora a um token, divididos entre todo mundo que usa esta extensão e os agentes dela. Nada aqui atualiza sozinho: as páginas leem o GitHub quando abrem e quando você aperta Atualizar.
- A página inicial faz 1 pedido mais 3 por repositório, e mostra no máximo 10 repositórios: 31 pedidos no máximo.
- A página de um repositório faz 3, mais 1 por pull request aberto (no máximo 10) enquanto Pull requests está aberto: 13 no máximo. Abrir Issues soma 1.
- A página inicial mostra quantos pedidos restam nesta hora. Se o GitHub pedir para esperar, as telas dizem até quando, e o app não pergunta de novo antes disso.

O que ela lê e envia: ela só fala com api.github.com. Envia o dono e o nome dos repositórios que você adiciona, nomes de branch, ids de commit, números de execução, o token e um id aleatório para cada pedido. Ela não conta ao GitHub quem no workspace está pedindo.

Bom saber:
- A branch padrão de um repositório é lida quando ele é adicionado. Se ela mudar no GitHub, pare de acompanhar o repositório e adicione de novo.
- Um repositório renomeado para de funcionar ("mudou de lugar"): pare de acompanhá-lo e adicione pelo nome novo.
- As issues abertas vêm da contagem do próprio GitHub, que inclui pull requests. As telas descontam os pull requests abertos quando há menos de 20.
- A aba Issues mostra as issues abertas entre as 30 issues e pull requests atualizados mais recentemente.
- Adicionar um repositório que já está na lista avisa em vez de adicionar duas vezes.
